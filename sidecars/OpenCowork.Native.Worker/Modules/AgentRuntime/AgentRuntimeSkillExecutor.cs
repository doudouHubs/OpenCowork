using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

internal static partial class AgentRuntimeSkillExecutor
{
    private const string SkillToolName = "Skill";
    private const string SkillsDirectoryName = ".agents/skills";
    private const string SkillFileName = "SKILL.md";

    public static bool IsSkillTool(string toolName)
    {
        return string.Equals(toolName, SkillToolName, StringComparison.Ordinal);
    }

    public static async Task<string> ExecuteAsync(
        NativeToolCallView call,
        JsonElement parameters,
        CancellationToken cancellationToken)
    {
        var skillName = ReadSkillName(call.Input);
        if (string.IsNullOrWhiteSpace(skillName))
        {
            return EncodeError("SkillName is required");
        }

        var snapshotLookup = ResolveSnapshotSkill(parameters, skillName);
        if (snapshotLookup.HasCatalog)
        {
            if (!string.IsNullOrWhiteSpace(snapshotLookup.Error))
            {
                return EncodeError(snapshotLookup.Error);
            }
            if (snapshotLookup.Skill is null)
            {
                return EncodeError($"Skill \"{skillName}\" was not found in this run's catalog");
            }

            var provenanceOrPolicyError = ValidateSnapshotProvenanceAndPolicy(
                snapshotLookup.Skill.Entry,
                snapshotLookup.Skill.Id);
            if (provenanceOrPolicyError is not null)
            {
                return EncodeError(provenanceOrPolicyError);
            }

            var unavailableDependencies = GetUnavailableBlockingDependencies(
                snapshotLookup.Skill.Entry,
                parameters);
            if (unavailableDependencies.Count > 0)
            {
                return EncodeError(
                    $"Skill \"{snapshotLookup.Skill.Name}\" cannot run because required dependencies are unavailable: " +
                    string.Join("; ", unavailableDependencies));
            }

            if (!snapshotLookup.Skill.Callable)
            {
                return EncodeError(
                    $"Skill \"{snapshotLookup.Skill.Name}\" is not callable under this run's source or product policy");
            }

            if (!snapshotLookup.Skill.Enabled)
            {
                return EncodeError($"Skill \"{snapshotLookup.Skill.Name}\" is disabled in this run's catalog");
            }

            if (string.IsNullOrWhiteSpace(snapshotLookup.Skill.Content))
            {
                return EncodeError(
                    $"Skill \"{snapshotLookup.Skill.Name}\" has no immutable content in this run's catalog");
            }

            if (string.IsNullOrWhiteSpace(snapshotLookup.Skill.WorkingDirectory))
            {
                return EncodeError(
                    $"Skill \"{snapshotLookup.Skill.Name}\" has no working directory in this run's catalog");
            }

            return BuildSkillContext(
                snapshotLookup.Skill.WorkingDirectory,
                snapshotLookup.Skill.Content,
                snapshotLookup.Skill.Id);
        }

        // 旧 Renderer 尚未传快照时保留用户级 .agents/skills 的兼容入口；
        // 一旦请求包含 catalog，就绝不回读实时磁盘，避免会话间目录串扰或内容漂移。
        var skillsRoot = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            SkillsDirectoryName);
        var skillDirectory = ResolveSkillDirectory(skillsRoot, skillName);
        if (skillDirectory is null)
        {
            return EncodeError($"Skill \"{skillName}\" not found");
        }

        var skillFilePath = Path.Combine(skillDirectory, SkillFileName);
        if (!File.Exists(skillFilePath))
        {
            return EncodeError($"Skill \"{skillName}\" not found at {skillFilePath}");
        }

        var raw = await File.ReadAllTextAsync(skillFilePath, cancellationToken);
        return BuildSkillContext(skillDirectory, raw);
    }

    private static string BuildSkillContext(string skillDirectory, string raw, string? skillId = null)
    {
        var content = StripFrontmatter(raw).TrimStart();
        return
            "<skill_context>\n" +
            (string.IsNullOrWhiteSpace(skillId) ? string.Empty : $"<skill_id>{skillId}</skill_id>\n") +
            $"<working_directory>{skillDirectory}</working_directory>\n" +
            "<instruction>CRITICAL: When executing any script mentioned in this skill, you MUST prepend the working_directory to form an absolute path. For example, if the skill says \"python scripts/foo.py\", you must run \"python " +
            skillDirectory +
            "/scripts/foo.py\". NEVER run scripts using bare relative paths like \"python scripts/foo.py\" — they will fail because your cwd is not the skill directory.</instruction>\n" +
            "</skill_context>\n\n" +
            content;
    }

    private static SnapshotLookup ResolveSnapshotSkill(JsonElement parameters, string requestedSkillName)
    {
        if (!parameters.TryGetProperty("skillCatalog", out var catalog) ||
            catalog.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
        {
            return SnapshotLookup.NoCatalog();
        }
        if (catalog.ValueKind != JsonValueKind.Object ||
            !catalog.TryGetProperty("entries", out var entries) ||
            entries.ValueKind != JsonValueKind.Array)
        {
            return SnapshotLookup.ErrorResult("The request skill catalog is malformed");
        }

        JsonElement? exactMatch = null;
        var legacyNameMatches = new List<JsonElement>();
        foreach (var entry in entries.EnumerateArray())
        {
            if (entry.ValueKind != JsonValueKind.Object)
            {
                continue;
            }
            var id = JsonHelpers.GetString(entry, "id");
            if (string.Equals(id, requestedSkillName, StringComparison.Ordinal))
            {
                exactMatch = entry;
                break;
            }
            var name = JsonHelpers.GetString(entry, "name");
            if (string.Equals(name, requestedSkillName, StringComparison.OrdinalIgnoreCase))
            {
                legacyNameMatches.Add(entry);
            }
        }

        if (exactMatch is { } exact)
        {
            return CreateSnapshotLookup(exact);
        }
        if (legacyNameMatches.Count == 1)
        {
            return CreateSnapshotLookup(legacyNameMatches[0]);
        }
        if (legacyNameMatches.Count > 1)
        {
            var ids = legacyNameMatches
                .Select(entry => JsonHelpers.GetString(entry, "id"))
                .Where(id => !string.IsNullOrWhiteSpace(id));
            return SnapshotLookup.ErrorResult(
                $"Skill \"{requestedSkillName}\" is ambiguous. Use one of these qualified ids: {string.Join(", ", ids)}");
        }
        return SnapshotLookup.ErrorResult($"Skill \"{requestedSkillName}\" was not found in this run's catalog");
    }

    private static SnapshotLookup CreateSnapshotLookup(JsonElement entry)
    {
        var id = JsonHelpers.GetString(entry, "id");
        var name = JsonHelpers.GetString(entry, "name");
        var content = JsonHelpers.GetString(entry, "content");
        var workingDirectory = JsonHelpers.GetString(entry, "workingDirectory");
        if (string.IsNullOrWhiteSpace(id) || string.IsNullOrWhiteSpace(name))
        {
            return SnapshotLookup.ErrorResult("A request skill catalog entry is missing its id or name");
        }
        return SnapshotLookup.Found(new SnapshotSkill(
            id,
            name,
            content ?? string.Empty,
            workingDirectory ?? string.Empty,
            JsonHelpers.GetBool(entry, "enabled", true),
            JsonHelpers.GetBool(entry, "callable", true),
            entry));
    }

    private static string? ValidateSnapshotProvenanceAndPolicy(JsonElement entry, string entryId)
    {
        // 快照正文来自 Renderer，但 Worker 仍须验证它与来源、限定 ID、产品策略自洽。
        // 这样既不回读磁盘破坏本次快照，又不会让篡改后的 callable 标志绕过来源隔离。
        if (!entry.TryGetProperty("source", out var source) || source.ValueKind != JsonValueKind.Object)
        {
            return "Skill catalog entry is missing a valid source declaration";
        }

        var sourceId = JsonHelpers.GetString(source, "id")?.Trim();
        if (string.IsNullOrWhiteSpace(sourceId) ||
            !entryId.StartsWith($"{sourceId}:", StringComparison.Ordinal))
        {
            return "Skill catalog entry id is not qualified by its declared source";
        }

        if (!source.TryGetProperty("enabled", out var sourceEnabled) ||
            sourceEnabled.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
        {
            return $"Skill \"{entryId}\" has an invalid source enabled state";
        }
        if (!sourceEnabled.GetBoolean())
        {
            return $"Skill \"{entryId}\" is disabled by its source";
        }

        if (!entry.TryGetProperty("policy", out var policy) ||
            policy.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
        {
            return null;
        }
        if (policy.ValueKind != JsonValueKind.Object ||
            !policy.TryGetProperty("products", out var products) ||
            products.ValueKind != JsonValueKind.Array)
        {
            return $"Skill \"{entryId}\" has an invalid product policy";
        }

        var hasProductRestriction = false;
        foreach (var product in products.EnumerateArray())
        {
            if (product.ValueKind != JsonValueKind.String ||
                string.IsNullOrWhiteSpace(product.GetString()))
            {
                return $"Skill \"{entryId}\" has an invalid product policy";
            }

            hasProductRestriction = true;
            var value = product.GetString()!;
            if (string.Equals(value, "codex", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(value, "opencowork", StringComparison.OrdinalIgnoreCase) ||
                string.Equals(value, "open-cowork", StringComparison.OrdinalIgnoreCase))
            {
                return null;
            }
        }

        return hasProductRestriction
            ? $"Skill \"{entryId}\" is not compatible with Codex or OpenCowork product policy"
            : null;
    }

    private static List<string> GetUnavailableBlockingDependencies(
        JsonElement entry,
        JsonElement parameters)
    {
        var messages = new List<string>();
        var seenMessages = new HashSet<string>(StringComparer.Ordinal);
        void AddMessage(string message)
        {
            if (seenMessages.Add(message))
            {
                messages.Add(message);
            }
        }

        if (!entry.TryGetProperty("dependencyStatus", out var statuses) ||
            statuses.ValueKind != JsonValueKind.Array)
        {
            return GetRequestScopeDependencyFailures(entry, parameters, messages, seenMessages);
        }

        foreach (var status in statuses.EnumerateArray())
        {
            if (status.ValueKind != JsonValueKind.Object ||
                !JsonHelpers.GetBool(status, "blocking", false) ||
                JsonHelpers.GetBool(status, "available", false))
            {
                continue;
            }
            var message = JsonHelpers.GetString(status, "message");
            if (!string.IsNullOrWhiteSpace(message))
            {
                AddMessage(message);
                continue;
            }
            if (status.TryGetProperty("dependency", out var dependency) &&
                dependency.ValueKind == JsonValueKind.Object)
            {
                var value = JsonHelpers.GetString(dependency, "value");
                if (!string.IsNullOrWhiteSpace(value))
                {
                    AddMessage(value);
                    continue;
                }
            }
            AddMessage("Unknown dependency");
        }
        return GetRequestScopeDependencyFailures(entry, parameters, messages, seenMessages);
    }

    private static List<string> GetRequestScopeDependencyFailures(
        JsonElement entry,
        JsonElement parameters,
        List<string> messages,
        HashSet<string> seenMessages)
    {
        var toolNames = ReadRequestToolNames(parameters);
        if (toolNames is null ||
            !entry.TryGetProperty("dependencies", out var dependencies) ||
            dependencies.ValueKind != JsonValueKind.Array)
        {
            return messages;
        }

        foreach (var dependency in dependencies.EnumerateArray())
        {
            if (dependency.ValueKind != JsonValueKind.Object)
            {
                continue;
            }

            var kind = JsonHelpers.GetString(dependency, "kind")?.Trim().ToLowerInvariant();
            var value = JsonHelpers.GetString(dependency, "value")?.Trim();
            if (string.IsNullOrWhiteSpace(kind) || string.IsNullOrWhiteSpace(value))
            {
                continue;
            }

            string? message = kind switch
            {
                "tool" when !toolNames.Contains(value) =>
                    $"Required tool \"{value}\" is not exposed to this run.",
                "mcp" when !toolNames.Any(name => name.StartsWith(
                    $"mcp__{value}__",
                    StringComparison.OrdinalIgnoreCase)) =>
                    $"Required MCP dependency \"{value}\" is not exposed to this run.",
                _ => null
            };
            if (message is not null && seenMessages.Add(message))
            {
                messages.Add(message);
            }
        }

        return messages;
    }

    private static HashSet<string>? ReadRequestToolNames(JsonElement parameters)
    {
        if (parameters.ValueKind != JsonValueKind.Object ||
            !parameters.TryGetProperty("tools", out var tools) ||
            tools.ValueKind != JsonValueKind.Array)
        {
            return null;
        }

        var names = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var tool in tools.EnumerateArray())
        {
            var name = JsonHelpers.GetString(tool, "name")?.Trim();
            if (!string.IsNullOrWhiteSpace(name))
            {
                names.Add(name);
            }
        }
        return names;
    }

    private sealed class SnapshotSkill
    {
        public SnapshotSkill(
            string id,
            string name,
            string content,
            string workingDirectory,
            bool enabled,
            bool callable,
            JsonElement entry)
        {
            Id = id;
            Name = name;
            Content = content;
            WorkingDirectory = workingDirectory;
            Enabled = enabled;
            Callable = callable;
            Entry = entry;
        }

        public string Id { get; }
        public string Name { get; }
        public string Content { get; }
        public string WorkingDirectory { get; }
        public bool Enabled { get; }
        public bool Callable { get; }
        public JsonElement Entry { get; }
    }

    private sealed class SnapshotLookup
    {
        private SnapshotLookup(bool hasCatalog, SnapshotSkill? skill, string? error)
        {
            HasCatalog = hasCatalog;
            Skill = skill;
            Error = error;
        }

        public bool HasCatalog { get; }
        public SnapshotSkill? Skill { get; }
        public string? Error { get; }

        public static SnapshotLookup NoCatalog() => new(false, null, null);
        public static SnapshotLookup Found(SnapshotSkill skill) => new(true, skill, null);
        public static SnapshotLookup ErrorResult(string error) => new(true, null, error);
    }

    private static string ReadSkillName(JsonElement input)
    {
        return (JsonHelpers.GetString(input, "SkillName") ??
                JsonHelpers.GetString(input, "skillName") ??
                JsonHelpers.GetString(input, "name") ??
                string.Empty)
            .Trim();
    }

    private static string? ResolveSkillDirectory(string skillsRoot, string skillName)
    {
        if (!Directory.Exists(skillsRoot))
        {
            return null;
        }

        var direct = Path.Combine(skillsRoot, skillName);
        if (IsSafeChildPath(skillsRoot, direct) &&
            File.Exists(Path.Combine(direct, SkillFileName)))
        {
            return Path.GetFullPath(direct);
        }

        foreach (var directory in Directory.EnumerateDirectories(skillsRoot))
        {
            if (string.Equals(Path.GetFileName(directory), skillName, StringComparison.OrdinalIgnoreCase) &&
                File.Exists(Path.Combine(directory, SkillFileName)))
            {
                return Path.GetFullPath(directory);
            }
        }

        return null;
    }

    private static bool IsSafeChildPath(string root, string candidate)
    {
        var fullRoot = Path.GetFullPath(root);
        var fullCandidate = Path.GetFullPath(candidate);
        return fullCandidate.StartsWith(fullRoot + Path.DirectorySeparatorChar, StringComparison.Ordinal) ||
            string.Equals(fullRoot, fullCandidate, StringComparison.Ordinal);
    }

    private static string StripFrontmatter(string raw)
    {
        return FrontmatterRegex().Replace(raw, string.Empty, 1);
    }

    private static string EncodeError(string message)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream))
        {
            writer.WriteStartObject();
            writer.WriteString("error", message);
            writer.WriteEndObject();
        }
        return Encoding.UTF8.GetString(stream.ToArray());
    }

    [GeneratedRegex("^---\\s*\\r?\\n[\\s\\S]*?\\r?\\n---\\s*(?:\\r?\\n)?")]
    private static partial Regex FrontmatterRegex();
}
