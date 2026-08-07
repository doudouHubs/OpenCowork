using System.Text.Json;
using System.Text.Json.Nodes;
using YamlDotNet.RepresentationModel;

internal sealed class SkillCompatibilityParsedDocument
{
    public required string Name { get; init; }
    public required string Description { get; init; }
    public string? ShortDescription { get; init; }
    public JsonObject? Interface { get; set; }
    public List<SkillCompatibilityDependency> Dependencies { get; } = [];
    public SkillCompatibilityPolicy? Policy { get; set; }
}

internal sealed record SkillCompatibilityDependency(
    string Kind,
    string Value,
    string? Description,
    string? Transport,
    string? Command,
    string? Url);

internal sealed record SkillCompatibilityPolicy(
    bool? AllowImplicitInvocation,
    IReadOnlyList<string> Products);

internal sealed record SkillCompatibilityParseDiagnostic(
    string Code,
    string Severity,
    string Message);

/// <summary>
/// Codex skill metadata only needs a small, deliberately conservative YAML subset here. The
/// package itself remains the source of truth, so unsupported YAML becomes a diagnostic instead
/// of being rewritten, guessed, or allowed to prevent unrelated skills from loading.
/// </summary>
internal static class SkillCompatibilityYaml
{
    public static SkillCompatibilityParsedDocument ParseSkill(
        string content,
        string fallbackName,
        List<SkillCompatibilityParseDiagnostic> diagnostics)
    {
        var name = fallbackName;
        var description = FirstContentLine(content);
        string? shortDescription = null;

        if (!TryExtractFrontmatter(content, out var frontmatter))
        {
            diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                "skill.frontmatter.missing",
                "warning",
                "SKILL.md does not contain a complete YAML frontmatter block; folder name is used."));
        }
        else if (TryLoadYamlMapping(frontmatter, out var mapping, out _))
        {
            name = ReadYamlScalar(mapping, "name") ?? name;
            description = ReadYamlScalar(mapping, "description") ?? description;
            if (GetYamlMapping(mapping, "metadata") is { } metadata)
            {
                shortDescription = ReadYamlScalar(metadata, "short-description") ??
                    ReadYamlScalar(metadata, "short_description");
            }
        }
        else
        {
            diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                "skill.frontmatter.invalid-yaml",
                "warning",
                "SKILL.md frontmatter is not valid YAML; a conservative best-effort parser was used."));

            // YAML 解析失败时只降级提取常见标量，包正文不修改，错误也会随 catalog 返回。
            var lines = ReadYamlLines(frontmatter, diagnostics, "skill.frontmatter");
            var metadataIndent = -1;
            for (var index = 0; index < lines.Count; index++)
            {
                var line = lines[index];
                if (!TrySplitMapping(line.Text, out var key, out var rawValue))
                {
                    continue;
                }

                if (line.Indent == 0 && string.Equals(key, "metadata", StringComparison.OrdinalIgnoreCase))
                {
                    metadataIndent = line.Indent;
                    continue;
                }

                if (line.Indent == 0 && string.Equals(key, "name", StringComparison.OrdinalIgnoreCase))
                {
                    name = ReadScalar(lines, ref index, rawValue, line.Indent, diagnostics, "skill.frontmatter.name")
                        ?? name;
                    continue;
                }

                if (line.Indent == 0 && string.Equals(key, "description", StringComparison.OrdinalIgnoreCase))
                {
                    description = ReadScalar(
                            lines,
                            ref index,
                            rawValue,
                            line.Indent,
                            diagnostics,
                            "skill.frontmatter.description")
                        ?? description;
                    continue;
                }

                if (metadataIndent >= 0 && line.Indent > metadataIndent &&
                    (string.Equals(key, "short-description", StringComparison.OrdinalIgnoreCase) ||
                     string.Equals(key, "short_description", StringComparison.OrdinalIgnoreCase)))
                {
                    shortDescription = ReadScalar(
                        lines,
                        ref index,
                        rawValue,
                        line.Indent,
                        diagnostics,
                        "skill.frontmatter.metadata.short-description");
                }
            }
        }

        name = NormalizeSingleLine(name);
        if (string.IsNullOrWhiteSpace(name))
        {
            name = fallbackName;
            diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                "skill.frontmatter.invalid-name",
                "warning",
                "SKILL.md frontmatter name is empty; folder name is used."));
        }

        description = NormalizeSingleLine(description);
        if (string.IsNullOrWhiteSpace(description))
        {
            diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                "skill.frontmatter.missing-description",
                "warning",
                "SKILL.md frontmatter does not provide a usable description."));
        }

        return new SkillCompatibilityParsedDocument
        {
            Name = name,
            Description = description,
            ShortDescription = NormalizeOptionalSingleLine(shortDescription)
        };
    }

    public static void ParseOpenAiMetadata(
        string content,
        SkillCompatibilityParsedDocument document,
        List<SkillCompatibilityParseDiagnostic> diagnostics)
    {
        if (TryParseOpenAiMetadataWithYamlDotNet(content, document, diagnostics))
        {
            return;
        }

        // 元数据本身是可选增强。无效 YAML 仍然可以让后续的保守读取提取少量字段，
        // 但诊断已明确标出，调用方不会把这种结果误当成完整 Codex 语义。
        var lines = ReadYamlLines(content, diagnostics, "skill.openai-yaml");
        var interfaceFields = new JsonObject();
        var products = new List<string>();
        var section = string.Empty;
        var sectionIndent = -1;
        var toolsIndent = -1;
        var productsIndent = -1;
        PendingDependency? pendingDependency = null;
        bool? allowImplicitInvocation = null;
        var sawPolicy = false;

        for (var index = 0; index < lines.Count; index++)
        {
            var line = lines[index];
            if (line.Indent == 0 && TrySplitMapping(line.Text, out var topLevelKey, out _))
            {
                FinalizeDependency(ref pendingDependency, document.Dependencies, diagnostics);
                section = topLevelKey.ToLowerInvariant();
                sectionIndent = line.Indent;
                toolsIndent = -1;
                productsIndent = -1;
                if (section == "policy")
                {
                    sawPolicy = true;
                }
                continue;
            }

            if (line.Indent <= sectionIndent)
            {
                continue;
            }

            if (section == "interface")
            {
                if (!TrySplitMapping(line.Text, out var key, out var rawValue))
                {
                    continue;
                }

                var normalizedKey = key.ToLowerInvariant();
                if (normalizedKey is not (
                        "display_name" or "short_description" or "icon_small" or "icon_large" or
                        "brand_color" or "default_prompt"))
                {
                    continue;
                }

                var interfaceValue = ReadScalar(
                    lines,
                    ref index,
                    rawValue,
                    line.Indent,
                    diagnostics,
                    $"interface.{key}");
                if (!string.IsNullOrWhiteSpace(interfaceValue))
                {
                    interfaceFields[ToCamelCase(normalizedKey)] = interfaceValue;
                }
                continue;
            }

            if (section == "policy")
            {
                if (productsIndent >= 0 && line.Indent > productsIndent && TryReadListItem(line.Text, out var product))
                {
                    AddProduct(products, product);
                    continue;
                }

                if (!TrySplitMapping(line.Text, out var key, out var rawValue))
                {
                    continue;
                }

                if (string.Equals(key, "allow_implicit_invocation", StringComparison.OrdinalIgnoreCase))
                {
                    var policyValue = ReadScalar(
                        lines,
                        ref index,
                        rawValue,
                        line.Indent,
                        diagnostics,
                        "policy.allow_implicit_invocation");
                    if (bool.TryParse(policyValue, out var parsed))
                    {
                        allowImplicitInvocation = parsed;
                    }
                    else if (!string.IsNullOrWhiteSpace(policyValue))
                    {
                        diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                            "skill.metadata.invalid-policy",
                            "warning",
                            "policy.allow_implicit_invocation must be true or false."));
                    }
                    continue;
                }

                if (string.Equals(key, "products", StringComparison.OrdinalIgnoreCase))
                {
                    var productsValue = rawValue.Trim();
                    if (productsValue.Length == 0)
                    {
                        productsIndent = line.Indent;
                    }
                    else
                    {
                        foreach (var productValue in ParseFlowList(productsValue))
                        {
                            AddProduct(products, productValue);
                        }
                    }
                }
                continue;
            }

            if (section != "dependencies")
            {
                continue;
            }

            if (TrySplitMapping(line.Text, out var dependencyKey, out var dependencyValue) &&
                string.Equals(dependencyKey, "tools", StringComparison.OrdinalIgnoreCase))
            {
                FinalizeDependency(ref pendingDependency, document.Dependencies, diagnostics);
                toolsIndent = line.Indent;
                if (!string.IsNullOrWhiteSpace(dependencyValue))
                {
                    diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                        "skill.metadata.unsupported-tools-shape",
                        "warning",
                        "dependencies.tools must be a YAML list."));
                }
                continue;
            }

            if (toolsIndent < 0 || line.Indent <= toolsIndent)
            {
                continue;
            }

            if (TryReadListItem(line.Text, out var dependencyItem))
            {
                FinalizeDependency(ref pendingDependency, document.Dependencies, diagnostics);
                pendingDependency = new PendingDependency();
                if (TrySplitMapping(dependencyItem, out var itemKey, out var itemValue))
                {
                    SetDependencyField(pendingDependency, itemKey, itemValue, lines, ref index, line.Indent, diagnostics);
                }
                else if (!string.IsNullOrWhiteSpace(dependencyItem))
                {
                    diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                        "skill.metadata.invalid-dependency",
                        "warning",
                        "A dependency tool entry must contain key/value fields."));
                }
                continue;
            }

            if (pendingDependency is not null &&
                TrySplitMapping(line.Text, out var field, out var dependencyFieldValue))
            {
                SetDependencyField(
                    pendingDependency,
                    field,
                    dependencyFieldValue,
                    lines,
                    ref index,
                    line.Indent,
                    diagnostics);
            }
        }

        FinalizeDependency(ref pendingDependency, document.Dependencies, diagnostics);
        if (interfaceFields.Count > 0)
        {
            document.Interface = interfaceFields;
        }
        if (sawPolicy)
        {
            document.Policy = new SkillCompatibilityPolicy(allowImplicitInvocation, products);
        }
    }

    private static void SetDependencyField(
        PendingDependency dependency,
        string rawKey,
        string rawValue,
        IReadOnlyList<YamlLine> lines,
        ref int index,
        int indent,
        List<SkillCompatibilityParseDiagnostic> diagnostics)
    {
        var value = ReadScalar(lines, ref index, rawValue, indent, diagnostics, $"dependencies.tools.{rawKey}");
        if (value is null)
        {
            return;
        }

        switch (rawKey.ToLowerInvariant())
        {
            case "type":
                dependency.Kind = value;
                break;
            case "value":
                dependency.Value = value;
                break;
            case "description":
                dependency.Description = value;
                break;
            case "transport":
                dependency.Transport = value;
                break;
            case "command":
                dependency.Command = value;
                break;
            case "url":
                dependency.Url = value;
                break;
        }
    }

    private static void FinalizeDependency(
        ref PendingDependency? pendingDependency,
        List<SkillCompatibilityDependency> dependencies,
        List<SkillCompatibilityParseDiagnostic> diagnostics)
    {
        var dependency = pendingDependency;
        pendingDependency = null;
        if (dependency is null)
        {
            return;
        }

        var kind = NormalizeSingleLine(dependency.Kind);
        var value = NormalizeSingleLine(dependency.Value);
        if (string.IsNullOrWhiteSpace(kind) || string.IsNullOrWhiteSpace(value))
        {
            diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                "skill.metadata.invalid-dependency",
                "warning",
                "A dependency tool entry is missing type or value and was ignored."));
            return;
        }

        dependencies.Add(new SkillCompatibilityDependency(
            kind,
            value,
            NormalizeOptionalSingleLine(dependency.Description),
            NormalizeOptionalSingleLine(dependency.Transport),
            NormalizeOptionalSingleLine(dependency.Command),
            NormalizeOptionalSingleLine(dependency.Url)));
    }

    private static bool TryParseOpenAiMetadataWithYamlDotNet(
        string content,
        SkillCompatibilityParsedDocument document,
        List<SkillCompatibilityParseDiagnostic> diagnostics)
    {
        if (!TryLoadYamlMapping(content, out var root, out var error))
        {
            diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                "skill.metadata.invalid-yaml",
                "warning",
                $"agents/openai.yaml is not valid YAML: {error}"));
            return false;
        }

        if (GetYamlMapping(root, "interface") is { } interfaceMapping)
        {
            var interfaceFields = new JsonObject();
            foreach (var (yamlName, jsonName) in InterfaceFieldNames())
            {
                var value = NormalizeOptionalSingleLine(ReadYamlScalar(interfaceMapping, yamlName));
                if (value is not null)
                {
                    interfaceFields[jsonName] = value;
                }
            }
            if (interfaceFields.Count > 0)
            {
                document.Interface = interfaceFields;
            }
        }

        if (GetYamlMapping(root, "dependencies") is { } dependenciesMapping &&
            GetYamlNode(dependenciesMapping, "tools") is { } toolsNode)
        {
            if (toolsNode is not YamlSequenceNode tools)
            {
                diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                    "skill.metadata.unsupported-tools-shape",
                    "warning",
                    "dependencies.tools must be a YAML list."));
            }
            else
            {
                foreach (var toolNode in tools.Children)
                {
                    if (toolNode is not YamlMappingNode tool)
                    {
                        diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                            "skill.metadata.invalid-dependency",
                            "warning",
                            "A dependency tool entry must be a mapping."));
                        continue;
                    }

                    var kind = NormalizeSingleLine(ReadYamlScalar(tool, "type"));
                    var value = NormalizeSingleLine(ReadYamlScalar(tool, "value"));
                    if (kind.Length == 0 || value.Length == 0)
                    {
                        diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                            "skill.metadata.invalid-dependency",
                            "warning",
                            "A dependency tool entry is missing type or value and was ignored."));
                        continue;
                    }

                    document.Dependencies.Add(new SkillCompatibilityDependency(
                        kind,
                        value,
                        NormalizeOptionalSingleLine(ReadYamlScalar(tool, "description")),
                        NormalizeOptionalSingleLine(ReadYamlScalar(tool, "transport")),
                        NormalizeOptionalSingleLine(ReadYamlScalar(tool, "command")),
                        NormalizeOptionalSingleLine(ReadYamlScalar(tool, "url"))));
                }
            }
        }

        if (GetYamlMapping(root, "policy") is { } policyMapping)
        {
            bool? allowImplicitInvocation = null;
            var allowImplicitText = ReadYamlScalar(policyMapping, "allow_implicit_invocation");
            if (!string.IsNullOrWhiteSpace(allowImplicitText))
            {
                if (bool.TryParse(allowImplicitText, out var parsed))
                {
                    allowImplicitInvocation = parsed;
                }
                else
                {
                    diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                        "skill.metadata.invalid-policy",
                        "warning",
                        "policy.allow_implicit_invocation must be true or false."));
                }
            }

            var products = new List<string>();
            foreach (var product in ReadYamlStringList(GetYamlNode(policyMapping, "products")))
            {
                AddProduct(products, product);
            }
            document.Policy = new SkillCompatibilityPolicy(allowImplicitInvocation, products);
        }

        return true;
    }

    private static bool TryLoadYamlMapping(string content, out YamlMappingNode mapping, out string error)
    {
        mapping = null!;
        error = string.Empty;
        try
        {
            var stream = new YamlStream();
            using var reader = new StringReader(content);
            stream.Load(reader);
            if (stream.Documents.Count != 1 || stream.Documents[0].RootNode is not YamlMappingNode root)
            {
                error = "document root must be a mapping";
                return false;
            }
            mapping = root;
            return true;
        }
        catch (Exception ex)
        {
            error = ex.Message;
            return false;
        }
    }

    private static YamlNode? GetYamlNode(YamlMappingNode mapping, string key)
    {
        foreach (var item in mapping.Children)
        {
            if (item.Key is YamlScalarNode scalar &&
                string.Equals(scalar.Value, key, StringComparison.OrdinalIgnoreCase))
            {
                return item.Value;
            }
        }
        return null;
    }

    private static YamlMappingNode? GetYamlMapping(YamlMappingNode mapping, string key)
    {
        return GetYamlNode(mapping, key) as YamlMappingNode;
    }

    private static string? ReadYamlScalar(YamlMappingNode mapping, string key)
    {
        return GetYamlNode(mapping, key) is YamlScalarNode scalar ? scalar.Value : null;
    }

    private static IEnumerable<string> ReadYamlStringList(YamlNode? node)
    {
        if (node is YamlSequenceNode sequence)
        {
            foreach (var item in sequence.Children)
            {
                if (item is YamlScalarNode scalar && !string.IsNullOrWhiteSpace(scalar.Value))
                {
                    yield return scalar.Value;
                }
            }
            yield break;
        }
        if (node is YamlScalarNode scalarNode && !string.IsNullOrWhiteSpace(scalarNode.Value))
        {
            foreach (var item in ParseFlowList(scalarNode.Value))
            {
                yield return item;
            }
        }
    }

    private static IEnumerable<(string YamlName, string JsonName)> InterfaceFieldNames()
    {
        yield return ("display_name", "displayName");
        yield return ("short_description", "shortDescription");
        yield return ("icon_small", "iconSmall");
        yield return ("icon_large", "iconLarge");
        yield return ("brand_color", "brandColor");
        yield return ("default_prompt", "defaultPrompt");
    }

    private static List<YamlLine> ReadYamlLines(
        string content,
        List<SkillCompatibilityParseDiagnostic> diagnostics,
        string context)
    {
        var lines = new List<YamlLine>();
        var rawLines = content.Replace("\r\n", "\n", StringComparison.Ordinal).Replace('\r', '\n').Split('\n');
        for (var index = 0; index < rawLines.Length; index++)
        {
            var raw = rawLines[index];
            var indent = 0;
            while (indent < raw.Length && raw[indent] == ' ')
            {
                indent++;
            }

            if (indent < raw.Length && raw[indent] == '\t')
            {
                diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                    "skill.metadata.tab-indentation",
                    "warning",
                    $"{context} contains tab indentation at line {index + 1}; that line was ignored."));
                continue;
            }

            var text = StripYamlComment(raw[indent..]).TrimEnd();
            if (text.Length > 0)
            {
                lines.Add(new YamlLine(indent, text, index + 1));
            }
        }
        return lines;
    }

    private static string? ReadScalar(
        IReadOnlyList<YamlLine> lines,
        ref int index,
        string rawValue,
        int parentIndent,
        List<SkillCompatibilityParseDiagnostic> diagnostics,
        string context)
    {
        var value = rawValue.Trim();
        if (value is not ("|" or ">" or "|-" or ">-" or "|+" or ">+"))
        {
            return ParseScalar(value, diagnostics, context);
        }

        var block = new List<string>();
        var cursor = index + 1;
        while (cursor < lines.Count && lines[cursor].Indent > parentIndent)
        {
            block.Add(lines[cursor].Text.Trim());
            cursor++;
        }

        if (block.Count == 0)
        {
            diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                "skill.metadata.empty-block-scalar",
                "warning",
                $"{context} declares an empty block scalar."));
            return string.Empty;
        }

        index = cursor - 1;
        return string.Join(' ', block);
    }

    private static string? ParseScalar(
        string value,
        List<SkillCompatibilityParseDiagnostic> diagnostics,
        string context)
    {
        if (value.Length == 0)
        {
            return string.Empty;
        }

        if (value.Length >= 2 && value[0] == '\'' && value[^1] == '\'')
        {
            return value[1..^1].Replace("''", "'", StringComparison.Ordinal);
        }

        if (value.Length >= 2 && value[0] == '"' && value[^1] == '"')
        {
            try
            {
                using var document = JsonDocument.Parse(value);
                return document.RootElement.ValueKind == JsonValueKind.String
                    ? document.RootElement.GetString()
                    : value[1..^1];
            }
            catch (JsonException)
            {
                diagnostics.Add(new SkillCompatibilityParseDiagnostic(
                    "skill.metadata.invalid-quoted-scalar",
                    "warning",
                    $"{context} has an invalid quoted scalar."));
                return value[1..^1];
            }
        }

        return value;
    }

    private static bool TryExtractFrontmatter(string content, out string frontmatter)
    {
        frontmatter = string.Empty;
        var normalized = content.Replace("\r\n", "\n", StringComparison.Ordinal).Replace('\r', '\n');
        var lines = normalized.Split('\n');
        if (lines.Length < 3 || !string.Equals(lines[0].Trim(), "---", StringComparison.Ordinal))
        {
            return false;
        }

        for (var index = 1; index < lines.Length; index++)
        {
            if (!string.Equals(lines[index].Trim(), "---", StringComparison.Ordinal))
            {
                continue;
            }
            frontmatter = string.Join('\n', lines[1..index]);
            return true;
        }

        return false;
    }

    private static string FirstContentLine(string content)
    {
        var normalized = content.Replace("\r\n", "\n", StringComparison.Ordinal).Replace('\r', '\n');
        var lines = normalized.Split('\n');
        var frontmatterEnded = lines.Length == 0 || !string.Equals(lines[0].Trim(), "---", StringComparison.Ordinal);
        for (var index = 0; index < lines.Length; index++)
        {
            var line = lines[index].Trim();
            if (!frontmatterEnded)
            {
                if (index > 0 && line == "---")
                {
                    frontmatterEnded = true;
                }
                continue;
            }
            if (line.Length > 0 && !line.StartsWith('#'))
            {
                return line;
            }
        }
        return string.Empty;
    }

    private static string StripYamlComment(string value)
    {
        var quote = '\0';
        var escaped = false;
        for (var index = 0; index < value.Length; index++)
        {
            var current = value[index];
            if (quote == '"' && current == '\\' && !escaped)
            {
                escaped = true;
                continue;
            }
            if ((current == '\'' || current == '"') && !escaped)
            {
                quote = quote == '\0' ? current : quote == current ? '\0' : quote;
                continue;
            }
            if (current == '#' && quote == '\0' && (index == 0 || char.IsWhiteSpace(value[index - 1])))
            {
                return value[..index];
            }
            escaped = false;
        }
        return value;
    }

    private static bool TrySplitMapping(string value, out string key, out string scalar)
    {
        key = string.Empty;
        scalar = string.Empty;
        var quote = '\0';
        var escaped = false;
        for (var index = 0; index < value.Length; index++)
        {
            var current = value[index];
            if (quote == '"' && current == '\\' && !escaped)
            {
                escaped = true;
                continue;
            }
            if ((current == '\'' || current == '"') && !escaped)
            {
                quote = quote == '\0' ? current : quote == current ? '\0' : quote;
                continue;
            }
            if (current == ':' && quote == '\0')
            {
                key = value[..index].Trim();
                scalar = value[(index + 1)..].TrimStart();
                return key.Length > 0;
            }
            escaped = false;
        }
        return false;
    }

    private static bool TryReadListItem(string value, out string item)
    {
        item = string.Empty;
        if (!value.StartsWith("-", StringComparison.Ordinal) ||
            (value.Length > 1 && !char.IsWhiteSpace(value[1])))
        {
            return false;
        }
        item = value[1..].TrimStart();
        return true;
    }

    private static IEnumerable<string> ParseFlowList(string value)
    {
        var trimmed = value.Trim();
        if (trimmed.StartsWith("[", StringComparison.Ordinal) && trimmed.EndsWith("]", StringComparison.Ordinal))
        {
            trimmed = trimmed[1..^1];
        }

        foreach (var item in trimmed.Split(',', StringSplitOptions.TrimEntries | StringSplitOptions.RemoveEmptyEntries))
        {
            yield return item.Trim(' ', '\'', '"');
        }
    }

    private static void AddProduct(ICollection<string> products, string value)
    {
        var normalized = NormalizeSingleLine(value).Trim(' ', '\'', '"');
        if (normalized.Length > 0 && !products.Contains(normalized, StringComparer.OrdinalIgnoreCase))
        {
            products.Add(normalized);
        }
    }

    private static string NormalizeSingleLine(string? value)
    {
        return string.Join(' ', (value ?? string.Empty).Split((char[]?)null, StringSplitOptions.RemoveEmptyEntries));
    }

    private static string? NormalizeOptionalSingleLine(string? value)
    {
        var normalized = NormalizeSingleLine(value);
        return normalized.Length == 0 ? null : normalized;
    }

    private static string ToCamelCase(string value)
    {
        var parts = value.Split('_', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length == 0)
        {
            return value;
        }
        return parts[0] + string.Concat(parts.Skip(1).Select(part => char.ToUpperInvariant(part[0]) + part[1..]));
    }

    private sealed class PendingDependency
    {
        public string? Kind { get; set; }
        public string? Value { get; set; }
        public string? Description { get; set; }
        public string? Transport { get; set; }
        public string? Command { get; set; }
        public string? Url { get; set; }
    }

    private sealed record YamlLine(int Indent, string Text, int Number);
}
