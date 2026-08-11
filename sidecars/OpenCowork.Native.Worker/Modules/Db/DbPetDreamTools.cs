using System.Text.Json;
using Microsoft.Data.Sqlite;

internal static class DbPetDreamTools
{
    private const string PetDreamSchema = """
        CREATE TABLE IF NOT EXISTS pet_dream_records (
          id TEXT PRIMARY KEY,
          created_at INTEGER NOT NULL,
          title TEXT NOT NULL DEFAULT '',
          creative_prompt TEXT NOT NULL DEFAULT '',
          effective_prompt TEXT NOT NULL DEFAULT '',
          keywords_json TEXT NOT NULL DEFAULT '[]',
          theme_id TEXT,
          theme_label TEXT,
          dream_text TEXT NOT NULL,
          sleep_talk TEXT NOT NULL DEFAULT '',
          emotion TEXT,
          self_appears INTEGER,
          image_file_name TEXT
        );

        CREATE INDEX IF NOT EXISTS idx_pet_dream_records_created_at
          ON pet_dream_records(created_at DESC);
        """;

    private const string PetDreamSelectSql = """
        SELECT id,
               created_at,
               title,
               creative_prompt,
               effective_prompt,
               keywords_json,
               theme_id,
               theme_label,
               dream_text,
               sleep_talk,
               emotion,
               self_appears,
               image_file_name
          FROM pet_dream_records
        """;

    public static WorkerResponse Initialize(JsonElement parameters)
    {
        var dbPath = DbConnectionFactory.ResolveDbPath(parameters);
        try
        {
            using var connection = DbConnectionFactory.OpenReadWriteCreate(parameters);
            EnsureSchema(connection);
            return WorkerResponse.Json(
                new DbInitializeResult(true, dbPath, null),
                WorkerJsonContext.Default.DbInitializeResult);
        }
        catch (Exception ex)
        {
            return WorkerResponse.Json(
                new DbInitializeResult(false, dbPath, ex.Message),
                WorkerJsonContext.Default.DbInitializeResult);
        }
    }

    public static WorkerResponse List(JsonElement parameters)
    {
        try
        {
            using var connection = DbConnectionFactory.OpenReadWrite(parameters);
            EnsureSchema(connection);
            using var command = connection.CreateCommand();
            command.CommandText = $"{PetDreamSelectSql} ORDER BY created_at DESC";
            return WorkerResponse.Json(ReadRows(command), WorkerJsonContext.Default.ListPetDreamRow);
        }
        catch (Exception ex)
        {
            return WorkerResponse.Error(ex.Message);
        }
    }

    public static WorkerResponse ListPage(JsonElement parameters)
    {
        try
        {
            using var connection = DbConnectionFactory.OpenReadWrite(parameters);
            EnsureSchema(connection);

            var page = Math.Max(1, JsonHelpers.GetInt(parameters, "page", 1));
            var pageSize = Math.Clamp(JsonHelpers.GetInt(parameters, "pageSize", 20), 1, 50);
            var offset = (long)(page - 1) * pageSize;

            // 总数和当前页一起返回，renderer 才能同时支持触底加载与底部页码跳转。
            using var countCommand = connection.CreateCommand();
            countCommand.CommandText = "SELECT COUNT(*) FROM pet_dream_records";
            var total = Convert.ToInt64(countCommand.ExecuteScalar() ?? 0);

            using var command = connection.CreateCommand();
            command.CommandText = $"{PetDreamSelectSql} ORDER BY created_at DESC, id DESC LIMIT $limit OFFSET $offset";
            command.Parameters.AddWithValue("$limit", pageSize);
            command.Parameters.AddWithValue("$offset", offset);
            return WorkerResponse.Json(
                new PetDreamPage(total, ReadRows(command)),
                WorkerJsonContext.Default.PetDreamPage);
        }
        catch (Exception ex)
        {
            return WorkerResponse.Error(ex.Message);
        }
    }

    public static WorkerResponse Save(JsonElement parameters)
    {
        try
        {
            using var connection = DbConnectionFactory.OpenReadWrite(parameters);
            EnsureSchema(connection);
            using var transaction = connection.BeginTransaction();
            var changed = DbSql.ExecuteNonQuery(
                connection,
                transaction,
                """
                INSERT OR REPLACE INTO pet_dream_records (
                  id,
                  created_at,
                  title,
                  creative_prompt,
                  effective_prompt,
                  keywords_json,
                  theme_id,
                  theme_label,
                  dream_text,
                  sleep_talk,
                  emotion,
                  self_appears,
                  image_file_name
                ) VALUES (
                  $id,
                  $createdAt,
                  $title,
                  $creativePrompt,
                  $effectivePrompt,
                  $keywordsJson,
                  $themeId,
                  $themeLabel,
                  $dreamText,
                  $sleepTalk,
                  $emotion,
                  $selfAppears,
                  $imageFileName
                )
                """,
                new DbSql.SqlParam("$id", RequireString(parameters, "id")),
                new DbSql.SqlParam(
                    "$createdAt",
                    JsonHelpers.GetLong(parameters, "createdAt", Now())),
                new DbSql.SqlParam(
                    "$title",
                    JsonHelpers.GetString(parameters, "title") ?? string.Empty),
                new DbSql.SqlParam(
                    "$creativePrompt",
                    JsonHelpers.GetString(parameters, "creativePrompt") ?? string.Empty),
                new DbSql.SqlParam(
                    "$effectivePrompt",
                    JsonHelpers.GetString(parameters, "effectivePrompt") ?? string.Empty),
                new DbSql.SqlParam("$keywordsJson", JsonHelpers.GetString(parameters, "keywordsJson") ?? "[]"),
                new DbSql.SqlParam("$themeId", JsonHelpers.GetString(parameters, "themeId")),
                new DbSql.SqlParam("$themeLabel", JsonHelpers.GetString(parameters, "themeLabel")),
                new DbSql.SqlParam(
                    "$dreamText",
                    RequireString(parameters, "dreamText")),
                new DbSql.SqlParam(
                    "$sleepTalk",
                    JsonHelpers.GetString(parameters, "sleepTalk") ?? string.Empty),
                new DbSql.SqlParam("$emotion", JsonHelpers.GetString(parameters, "emotion")),
                new DbSql.SqlParam(
                    "$selfAppears",
                    GetBoolNullable(parameters, "selfAppears") is { } selfAppears
                        ? selfAppears ? 1 : 0
                        : null),
                new DbSql.SqlParam("$imageFileName", JsonHelpers.GetString(parameters, "imageFileName")));
            transaction.Commit();
            return Mutation(changed);
        }
        catch (Exception ex)
        {
            return MutationError(ex.Message);
        }
    }

    private static void EnsureSchema(SqliteConnection connection)
    {
        using var command = connection.CreateCommand();
        command.CommandText = PetDreamSchema;
        command.ExecuteNonQuery();

        // 独立梦境库不经过主库迁移器，旧客户端创建的表必须在这里增量补列。
        using var columns = connection.CreateCommand();
        columns.CommandText = "PRAGMA table_info(pet_dream_records)";
        var hasTitleColumn = false;
        using (var reader = columns.ExecuteReader())
        {
            while (reader.Read())
            {
                if (string.Equals(reader.GetString(1), "title", StringComparison.Ordinal))
                {
                    hasTitleColumn = true;
                    break;
                }
            }
        }

        if (hasTitleColumn) return;

        using var alter = connection.CreateCommand();
        alter.CommandText = "ALTER TABLE pet_dream_records ADD COLUMN title TEXT NOT NULL DEFAULT ''";
        alter.ExecuteNonQuery();
    }

    private static List<PetDreamRow> ReadRows(SqliteCommand command)
    {
        using var reader = command.ExecuteReader();
        var rows = new List<PetDreamRow>();
        while (reader.Read())
        {
            rows.Add(new PetDreamRow
            {
                Id = reader.GetString(0),
                CreatedAt = reader.GetInt64(1),
                Title = reader.GetString(2),
                CreativePrompt = reader.GetString(3),
                EffectivePrompt = reader.GetString(4),
                KeywordsJson = reader.GetString(5),
                ThemeId = reader.IsDBNull(6) ? null : reader.GetString(6),
                ThemeLabel = reader.IsDBNull(7) ? null : reader.GetString(7),
                DreamText = reader.GetString(8),
                SleepTalk = reader.GetString(9),
                Emotion = reader.IsDBNull(10) ? null : reader.GetString(10),
                SelfAppears = reader.IsDBNull(11) ? null : reader.GetInt32(11),
                ImageFileName = reader.IsDBNull(12) ? null : reader.GetString(12)
            });
        }

        return rows;
    }

    private static bool? GetBoolNullable(JsonElement parameters, string name)
    {
        if (parameters.ValueKind != JsonValueKind.Object || !parameters.TryGetProperty(name, out var property))
        {
            return null;
        }

        return property.ValueKind switch
        {
            JsonValueKind.True => true,
            JsonValueKind.False => false,
            _ => null
        };
    }

    private static WorkerResponse Mutation(int changed)
    {
        return WorkerResponse.Json(
            new PetDreamMutationResult(true, changed, null),
            WorkerJsonContext.Default.PetDreamMutationResult);
    }

    private static WorkerResponse MutationError(string error)
    {
        return WorkerResponse.Json(
            new PetDreamMutationResult(false, 0, error),
            WorkerJsonContext.Default.PetDreamMutationResult);
    }

    private static string RequireString(JsonElement parameters, string name)
    {
        return JsonHelpers.GetString(parameters, name) is { Length: > 0 } value
            ? value
            : throw new InvalidOperationException($"Missing required pet dream field: {name}");
    }

    private static long Now()
    {
        return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    }
}
