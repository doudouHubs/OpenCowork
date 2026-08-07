using System.Security.Cryptography;
using System.Text;
using System.Text.Json;

internal sealed class AgentRuntimeOpenAIPromptCacheState
{
    public AgentRuntimeOpenAIPromptCacheState(
        string protocol,
        bool enabled,
        bool supportsPromptCacheOptions,
        bool supportsPromptCacheRetention,
        int explicitBreakpointBudget,
        bool supportsExplicitPromptCacheBreakpoints)
    {
        Protocol = protocol;
        Enabled = enabled;
        SupportsPromptCacheOptions = supportsPromptCacheOptions;
        SupportsPromptCacheRetention = supportsPromptCacheRetention;
        RemainingExplicitBreakpoints = explicitBreakpointBudget;
        SupportsExplicitPromptCacheBreakpoints = supportsExplicitPromptCacheBreakpoints;
    }

    public string Protocol { get; }
    public bool Enabled { get; }
    public bool SupportsPromptCacheOptions { get; }
    public bool SupportsPromptCacheRetention { get; }
    public bool SupportsExplicitPromptCacheBreakpoints { get; }
    public int RemainingExplicitBreakpoints { get; private set; }

    public bool TryUseExplicitBreakpoint()
    {
        if (!Enabled ||
            !SupportsPromptCacheOptions ||
            !SupportsExplicitPromptCacheBreakpoints ||
            RemainingExplicitBreakpoints <= 0)
        {
            return false;
        }

        RemainingExplicitBreakpoints--;
        return true;
    }
}

internal static class AgentRuntimeOpenAIPromptCache
{
    public const string KeyOnlyProtocol = "key-only";
    public const string Gpt56Protocol = "gpt-5.6";
    public const string RetentionProtocol = "retention";
    public const string DisabledProtocol = "disabled";

    private const int PromptCacheKeyMaxLength = 64;
    private static readonly string[] WireCacheFieldNames =
    [
        "prompt_cache_key",
        "prompt_cache_options",
        "prompt_cache_retention",
        "prompt_cache_breakpoint"
    ];

    public static AgentRuntimeOpenAIPromptCacheState CreateState(JsonElement provider)
    {
        var protocol = ResolveProtocol(provider);
        // 旧配置没有协议字段时使用 key-only；只有显式 false 或 disabled 才会关闭缓存。
        var enabled = protocol != DisabledProtocol &&
            JsonHelpers.GetBool(provider, "enablePromptCache", true);
        var supportsPromptCacheOptions =
            enabled &&
            protocol == Gpt56Protocol;
        var supportsPromptCacheRetention =
            enabled &&
            protocol == RetentionProtocol;

        var mode = ResolvePromptCacheOptionsMode(provider);
        var explicitBreakpointBudget = supportsPromptCacheOptions
            ? (string.Equals(mode, "explicit", StringComparison.OrdinalIgnoreCase) ? 4 : 0)
            : 0;
        var omitted = AgentRuntimeProviderSupport.GetOmittedBodyKeys(provider);
        // breakpoint 写在 input/messages 的内容块内部，通用顶层 body 过滤器无法直接拦截；
        // 仍使用同一份 omitBodyKeys，让不支持该扩展字段的兼容网关可以精确关闭它。
        var supportsExplicitPromptCacheBreakpoints =
            string.Equals(mode, "explicit", StringComparison.OrdinalIgnoreCase) &&
            !omitted.Contains("prompt_cache_breakpoint");
        return new AgentRuntimeOpenAIPromptCacheState(
            protocol,
            enabled,
            supportsPromptCacheOptions,
            supportsPromptCacheRetention,
            explicitBreakpointBudget,
            supportsExplicitPromptCacheBreakpoints);
    }

    public static string ResolveProtocol(JsonElement provider)
    {
        if (!JsonHelpers.GetBool(provider, "enablePromptCache", true))
        {
            return DisabledProtocol;
        }

        var configured = JsonHelpers.GetString(provider, "promptCacheProtocol")?.Trim().ToLowerInvariant();
        return configured is KeyOnlyProtocol or Gpt56Protocol or RetentionProtocol or DisabledProtocol
            ? configured!
            : KeyOnlyProtocol;
    }

    public static void WriteRequestControls(
        Utf8JsonWriter writer,
        JsonElement provider,
        HashSet<string> omitted,
        AgentRuntimeOpenAIPromptCacheState state)
    {
        if (!state.Enabled)
        {
            return;
        }

        if (state.SupportsPromptCacheOptions)
        {
            if (!omitted.Contains("prompt_cache_options") &&
                !HasBodyOverride(provider, "prompt_cache_options"))
            {
                writer.WritePropertyName("prompt_cache_options");
                writer.WriteStartObject();
                writer.WriteString("mode", "implicit");
                writer.WriteString("ttl", "30m");
                writer.WriteEndObject();
                omitted.Add("prompt_cache_options");
            }
            return;
        }

        if (state.SupportsPromptCacheRetention &&
            !omitted.Contains("prompt_cache_retention") &&
            !HasBodyOverride(provider, "prompt_cache_retention"))
        {
            writer.WriteString("prompt_cache_retention", "24h");
            omitted.Add("prompt_cache_retention");
        }
    }

    public static void ApplyProtocolOmissions(
        HashSet<string> omitted,
        AgentRuntimeOpenAIPromptCacheState state)
    {
        foreach (var propertyName in WireCacheFieldNames)
        {
            var supported = propertyName switch
            {
                // prompt_cache_breakpoint 只能嵌在 input/messages 内容块中，不能让通用
                // body override 把它错误地写成顶层字段。
                "prompt_cache_breakpoint" => false,
                "prompt_cache_options" => state.Enabled && state.SupportsPromptCacheOptions,
                "prompt_cache_retention" => state.Enabled && state.SupportsPromptCacheRetention,
                "prompt_cache_key" => state.Enabled,
                _ => false
            };
            if (!supported)
            {
                omitted.Add(propertyName);
            }
        }
    }

    public static void WriteExplicitBreakpoint(Utf8JsonWriter writer)
    {
        writer.WritePropertyName("prompt_cache_breakpoint");
        writer.WriteStartObject();
        writer.WriteString("mode", "explicit");
        writer.WriteEndObject();
    }

    public static IReadOnlyList<string> GetWireFields(string body)
    {
        var present = new HashSet<string>(StringComparer.Ordinal);
        try
        {
            using var document = JsonDocument.Parse(body);
            CollectWireFields(document.RootElement, present);
        }
        catch (JsonException)
        {
            // Debug metadata must never make a successful provider response fail. An invalid
            // body is already reported by the request path, so return the fields we can prove.
        }

        return WireCacheFieldNames.Where(present.Contains).ToArray();
    }

    public static string? ResolvePromptCacheKeyHash(
        JsonElement provider,
        string? body = null)
    {
        var actualFields = body is null ? null : GetWireFields(body);
        if (ResolveProtocol(provider) == DisabledProtocol ||
            AgentRuntimeProviderSupport.GetOmittedBodyKeys(provider).Contains("prompt_cache_key") ||
            actualFields is not null && !actualFields.Contains("prompt_cache_key"))
        {
            return null;
        }

        var configured = ReadWirePromptCacheKey(body) ??
            ResolveBodyOverrideString(provider, "prompt_cache_key") ??
            JsonHelpers.GetString(provider, "promptCacheKey");
        var value = ClampPromptCacheKey(configured);
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(value));
        return Convert.ToHexString(hash).ToLowerInvariant()[..16];
    }

    public static bool HasBodyOverride(JsonElement provider, string propertyName)
    {
        return provider.TryGetProperty("requestOverrides", out var overrides) &&
            overrides.ValueKind == JsonValueKind.Object &&
            overrides.TryGetProperty("body", out var body) &&
            body.ValueKind == JsonValueKind.Object &&
            body.TryGetProperty(propertyName, out _);
    }

    public static string? ResolveBodyOverrideString(JsonElement provider, string propertyName)
    {
        if (!provider.TryGetProperty("requestOverrides", out var overrides) ||
            overrides.ValueKind != JsonValueKind.Object ||
            !overrides.TryGetProperty("body", out var body) ||
            body.ValueKind != JsonValueKind.Object ||
            !body.TryGetProperty(propertyName, out var property) ||
            property.ValueKind != JsonValueKind.String)
        {
            return null;
        }

        return property.GetString();
    }

    public static string? ClampPromptCacheKey(string? value)
    {
        if (string.IsNullOrWhiteSpace(value))
        {
            return null;
        }

        var trimmed = value.Trim();
        var builder = new StringBuilder();
        var count = 0;
        foreach (var rune in trimmed.EnumerateRunes())
        {
            if (count >= PromptCacheKeyMaxLength)
            {
                break;
            }
            builder.Append(rune.ToString());
            count++;
        }
        return builder.ToString();
    }

    private static string ResolvePromptCacheOptionsMode(JsonElement provider)
    {
        if (!provider.TryGetProperty("requestOverrides", out var overrides) ||
            overrides.ValueKind != JsonValueKind.Object ||
            !overrides.TryGetProperty("body", out var body) ||
            body.ValueKind != JsonValueKind.Object ||
            !body.TryGetProperty("prompt_cache_options", out var options) ||
            options.ValueKind != JsonValueKind.Object ||
            !options.TryGetProperty("mode", out var mode) ||
            mode.ValueKind != JsonValueKind.String ||
            mode.GetString() is not { Length: > 0 } modeValue)
        {
            return "implicit";
        }

        return modeValue;
    }

    private static void CollectWireFields(JsonElement value, HashSet<string> present)
    {
        if (value.ValueKind == JsonValueKind.Object)
        {
            foreach (var property in value.EnumerateObject())
            {
                if (WireCacheFieldNames.Contains(property.Name, StringComparer.Ordinal))
                {
                    present.Add(property.Name);
                }
                CollectWireFields(property.Value, present);
            }
            return;
        }

        if (value.ValueKind == JsonValueKind.Array)
        {
            foreach (var item in value.EnumerateArray())
            {
                CollectWireFields(item, present);
            }
        }
    }

    private static string? ReadWirePromptCacheKey(string? body)
    {
        if (string.IsNullOrWhiteSpace(body))
        {
            return null;
        }

        try
        {
            using var document = JsonDocument.Parse(body);
            return document.RootElement.ValueKind == JsonValueKind.Object &&
                document.RootElement.TryGetProperty("prompt_cache_key", out var key) &&
                key.ValueKind == JsonValueKind.String
                    ? key.GetString()
                    : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }
}
