using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

internal sealed record SkillCompatibilitySource(
    string Id,
    string Kind,
    string Scope,
    string RootPath,
    bool Enabled,
    bool ReadOnly,
    string DisplayName,
    IReadOnlySet<string> ExcludedTopLevelDirectories);

internal sealed record SkillCompatibilityDiagnostic(
    string Code,
    string Severity,
    string Message,
    string? SourceId = null,
    string? Path = null,
    string? EntryId = null);

internal sealed record SkillCompatibilityEntry(
    string Id,
    string Name,
    string PackagePath,
    string ManifestPath,
    SkillCompatibilitySource Source,
    JsonObject Node);

internal sealed class SkillCompatibilityCatalogBuild
{
    public List<SkillCompatibilitySource> Sources { get; } = [];
    public List<SkillCompatibilityEntry> Entries { get; } = [];
    public List<SkillCompatibilityDiagnostic> Diagnostics { get; } = [];
}

/// <summary>
/// 只读挂载 Codex 已存在的技能包。这里刻意把“发现外部包”和“复制成用户包”分开，避免
/// 目录浏览、开关或解析元数据时意外修改 Codex 的任何文件。
/// </summary>
internal static class SkillCompatibilityCatalog
{
    private const int ProtocolVersion = 1;
    private const string SkillFileName = "SKILL.md";
    private const string OpenAiMetadataRelativePath = "agents/openai.yaml";
    private const string CompatibilityConfigKey = "skills.codexCompatibility";
    private const int MaxSkillDirectoryDepth = 6;
    private const int MaxSkillDirectoriesPerRoot = 2_000;
    private const int MaxSkillEntriesPerRoot = 20_000;
    private static readonly object Sync = new();
    private static readonly StringComparer PathComparer = OperatingSystem.IsWindows()
        ? StringComparer.OrdinalIgnoreCase
        : StringComparer.Ordinal;
    private static readonly StringComparison PathComparison = OperatingSystem.IsWindows()
        ? StringComparison.OrdinalIgnoreCase
        : StringComparison.Ordinal;

    public static WorkerResponse Catalog(JsonElement parameters)
    {
        lock (Sync)
        {
            var build = BuildCatalog(parameters);
            return ToResponse(BuildSnapshotNode(build));
        }
    }

    public static WorkerResponse CodexDiscover(JsonElement parameters)
    {
        lock (Sync)
        {
            var build = DiscoverOnly(parameters);
            return ToResponse(BuildDiscoveryReportNode(build));
        }
    }

    public static WorkerResponse SourceList(JsonElement parameters)
    {
        lock (Sync)
        {
            var build = DiscoverOnly(parameters);
            return ToResponse(BuildDiscoveryReportNode(build));
        }
    }

    public static WorkerResponse SourceSetEnabled(JsonElement parameters)
    {
        var sourceId = (JsonHelpers.GetString(parameters, "sourceId") ?? JsonHelpers.GetString(parameters, "id") ?? string.Empty)
            .Trim();
        if (sourceId.Length == 0)
        {
            return ToResponse(Mutation(false, "Missing sourceId"));
        }

        if (parameters.ValueKind != JsonValueKind.Object || !parameters.TryGetProperty("enabled", out var enabledElement) ||
            enabledElement.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
        {
            return ToResponse(Mutation(false, "enabled must be a boolean"));
        }

        var enabled = enabledElement.GetBoolean();
        lock (Sync)
        {
            var discovery = DiscoverOnly(parameters);
            var source = discovery.Sources.FirstOrDefault(item => string.Equals(item.Id, sourceId, StringComparison.Ordinal));
            if (source is null)
            {
                return ToResponse(Mutation(false, $"Skill source \"{sourceId}\" was not discovered"));
            }

            var overrides = ReadSourceEnabledOverrides();
            overrides[sourceId] = enabled;
            WriteSourceEnabledOverrides(overrides);

            var result = Mutation(true, null);
            result["source"] = BuildSourceNode(source with { Enabled = enabled });
            return ToResponse(result);
        }
    }

    public static WorkerResponse Fork(JsonElement parameters)
    {
        var entryId = (JsonHelpers.GetString(parameters, "entryId") ?? string.Empty).Trim();
        var targetName = (JsonHelpers.GetString(parameters, "targetName") ?? string.Empty).Trim();
        if (entryId.Length == 0 || targetName.Length == 0)
        {
            return ToResponse(new JsonObject
            {
                ["success"] = false,
                ["error"] = "entryId and targetName are required"
            });
        }
        if (!IsSafeForkTargetName(targetName))
        {
            return ToResponse(new JsonObject
            {
                ["success"] = false,
                ["error"] = "targetName must be a single safe directory name"
            });
        }

        lock (Sync)
        {
            var build = BuildCatalog(parameters);
            var entry = build.Entries.FirstOrDefault(item => string.Equals(item.Id, entryId, StringComparison.Ordinal));
            if (entry is null)
            {
                return ToResponse(new JsonObject
                {
                    ["success"] = false,
                    ["error"] = $"Skill entry \"{entryId}\" was not found"
                });
            }
            if (!entry.Source.ReadOnly)
            {
                return ToResponse(new JsonObject
                {
                    ["success"] = false,
                    ["error"] = "The selected skill is already writable and does not need a fork"
                });
            }

            var sharedRoot = GetSharedSkillsRoot();
            var targetPath = ResolvePathUnderRoot(sharedRoot, targetName);
            if (Directory.Exists(targetPath) || File.Exists(targetPath))
            {
                return ToResponse(new JsonObject
                {
                    ["success"] = false,
                    ["error"] = $"Skill target \"{targetName}\" already exists"
                });
            }

            var stageName = $".{targetName}.fork-{Guid.NewGuid():N}";
            var stagePath = ResolvePathUnderRoot(sharedRoot, stageName);
            try
            {
                Directory.CreateDirectory(sharedRoot);
                EnsurePackageIsContained(entry);
                CopyPackageTree(entry.PackagePath, stagePath);
                Directory.Move(stagePath, targetPath);

                // 复制完成后重新目录化，确保返回对象和正常 catalog 的 ID、策略、依赖状态完全一致。
                var refreshed = BuildCatalog(parameters);
                var forkedEntry = refreshed.Entries.FirstOrDefault(item =>
                    string.Equals(item.Source.Id, "opencowork-local", StringComparison.Ordinal) &&
                    string.Equals(item.PackagePath, targetPath, PathComparison));
                if (forkedEntry is null)
                {
                    throw new InvalidOperationException("Forked skill could not be cataloged");
                }

                return ToResponse(new JsonObject
                {
                    ["success"] = true,
                    ["entry"] = forkedEntry.Node
                });
            }
            catch (Exception ex)
            {
                TryDeleteForkStage(sharedRoot, stagePath);
                WorkerLog.Warn($"skills fork failed entryId={entryId} error={ex.GetType().Name}: {ex.Message}");
                return ToResponse(new JsonObject
                {
                    ["success"] = false,
                    ["error"] = ex.Message
                });
            }
        }
    }

    private static SkillCompatibilityCatalogBuild DiscoverOnly(JsonElement parameters)
    {
        var build = new SkillCompatibilityCatalogBuild();
        foreach (var source in DiscoverSources(parameters, build.Diagnostics))
        {
            build.Sources.Add(source);
        }
        return build;
    }

    private static SkillCompatibilityCatalogBuild BuildCatalog(JsonElement parameters)
    {
        var build = DiscoverOnly(parameters);
        var knownTools = ReadKnownNames(parameters, "toolNames", "availableTools", "tools");
        var knownMcp = ReadKnownNames(parameters, "mcpServers", "mcpTools", "availableMcp");

        foreach (var source in build.Sources)
        {
            foreach (var manifestPath in EnumerateSkillManifests(source, build.Diagnostics))
            {
                AddSkillEntry(build, source, manifestPath, knownTools, knownMcp);
            }
        }

        ApplyDisplayNames(build.Entries);
        return build;
    }

    private static void AddSkillEntry(
        SkillCompatibilityCatalogBuild build,
        SkillCompatibilitySource source,
        string manifestPath,
        IReadOnlySet<string> knownTools,
        IReadOnlySet<string> knownMcp)
    {
        var packagePath = Path.GetDirectoryName(manifestPath);
        if (string.IsNullOrWhiteSpace(packagePath) ||
            !IsContainedPath(source.RootPath, packagePath) ||
            !IsContainedPath(source.RootPath, manifestPath))
        {
            build.Diagnostics.Add(new SkillCompatibilityDiagnostic(
                "skill.path.escape",
                "error",
                "Discovered skill path escapes its registered source root and was ignored.",
                source.Id,
                manifestPath));
            return;
        }

        var relativePackagePath = NormalizeRelativePackagePath(Path.GetRelativePath(source.RootPath, packagePath));
        if (relativePackagePath is null)
        {
            build.Diagnostics.Add(new SkillCompatibilityDiagnostic(
                "skill.package-path.invalid",
                "error",
                "Skill package path could not be represented safely relative to its source root.",
                source.Id,
                packagePath));
            return;
        }

        var entryId = $"{source.Id}:{relativePackagePath}";
        try
        {
            var content = File.ReadAllText(manifestPath);
            var parseDiagnostics = new List<SkillCompatibilityParseDiagnostic>();
            var fallbackName = Path.GetFileName(packagePath.TrimEnd(Path.DirectorySeparatorChar, Path.AltDirectorySeparatorChar));
            if (string.IsNullOrWhiteSpace(fallbackName))
            {
                fallbackName = "skill";
            }

            var parsed = SkillCompatibilityYaml.ParseSkill(content, fallbackName, parseDiagnostics);
            var metadataPath = Path.Combine(packagePath, OpenAiMetadataRelativePath);
            var metadataExists = File.Exists(metadataPath);
            string? metadataContent = null;
            if (metadataExists)
            {
                try
                {
                    // 结构化字段只服务当前兼容层；原文快照保留未知 YAML 字段，后续 fork 或升级不会静默丢失。
                    metadataContent = File.ReadAllText(metadataPath);
                    SkillCompatibilityYaml.ParseOpenAiMetadata(metadataContent, parsed, parseDiagnostics);
                }
                catch (Exception ex)
                {
                    parseDiagnostics.Add(new SkillCompatibilityParseDiagnostic(
                        "skill.metadata.read-failed",
                        "warning",
                        $"Unable to parse agents/openai.yaml: {ex.Message}"));
                }
            }
            // 运行快照同时依赖说明正文和可选元数据；两者任一变化都必须失效旧 catalog revision。
            var contentHash = CalculateHash($"{content}\0{metadataContent ?? string.Empty}");

            foreach (var diagnostic in parseDiagnostics)
            {
                build.Diagnostics.Add(new SkillCompatibilityDiagnostic(
                    diagnostic.Code,
                    diagnostic.Severity,
                    diagnostic.Message,
                    source.Id,
                    manifestPath,
                    entryId));
            }

            var dependencies = BuildDependencyNodes(parsed.Dependencies);
            var dependencyStatus = BuildDependencyStatusNodes(
                parsed.Dependencies,
                packagePath,
                knownTools,
                knownMcp,
                out var hasBlockingDependency);
            var productCompatible = IsProductCompatible(parsed.Policy);
            if (!productCompatible)
            {
                build.Diagnostics.Add(new SkillCompatibilityDiagnostic(
                    "skill.policy.product-mismatch",
                    "warning",
                    "Skill policy does not include codex or opencowork, so this skill is retained but not callable.",
                    source.Id,
                    metadataPath,
                    entryId));
            }
            if (hasBlockingDependency)
            {
                build.Diagnostics.Add(new SkillCompatibilityDiagnostic(
                    "skill.dependency.unavailable",
                    "error",
                    "One or more required skill dependencies are unavailable; no installation or permission escalation was attempted.",
                    source.Id,
                    metadataPath,
                    entryId));
            }

            // 来源开关和可调用性是两层状态：关闭来源才让 entry.enabled 为 false；
            // 产品限制或依赖缺失仍保留为已挂载但不可调用，供 UI 给出准确诊断。
            var callable = source.Enabled && productCompatible && !hasBlockingDependency;
            var node = new JsonObject
            {
                ["id"] = entryId,
                ["name"] = parsed.Name,
                ["displayName"] = parsed.Name,
                ["description"] = parsed.Description,
                ["source"] = BuildSourceNode(source),
                ["scope"] = source.Scope,
                ["enabled"] = source.Enabled,
                ["readOnly"] = source.ReadOnly,
                ["promptVisible"] = callable && parsed.Policy?.AllowImplicitInvocation != false,
                ["workingDirectory"] = packagePath,
                ["packagePath"] = packagePath,
                ["manifestPath"] = manifestPath,
                ["contentHash"] = contentHash,
                ["content"] = content,
                ["dependencies"] = dependencies,
                ["dependencyStatus"] = dependencyStatus,
                ["callable"] = callable
            };
            if (!string.IsNullOrWhiteSpace(parsed.ShortDescription))
            {
                node["shortDescription"] = parsed.ShortDescription;
            }
            if (metadataExists)
            {
                node["metadataPath"] = metadataPath;
                if (metadataContent is not null)
                {
                    node["metadataContent"] = metadataContent;
                }
            }
            if (parsed.Interface is not null)
            {
                node["interface"] = parsed.Interface;
                if (node["shortDescription"] is null && parsed.Interface["shortDescription"] is JsonValue shortDescription &&
                    shortDescription.TryGetValue<string>(out var interfaceShortDescription) &&
                    !string.IsNullOrWhiteSpace(interfaceShortDescription))
                {
                    node["shortDescription"] = interfaceShortDescription;
                }
            }
            if (parsed.Policy is not null)
            {
                node["policy"] = BuildPolicyNode(parsed.Policy);
            }

            build.Entries.Add(new SkillCompatibilityEntry(
                entryId,
                parsed.Name,
                packagePath,
                manifestPath,
                source,
                node));
        }
        catch (Exception ex)
        {
            build.Diagnostics.Add(new SkillCompatibilityDiagnostic(
                "skill.package.read-failed",
                "error",
                $"Unable to read skill package: {ex.Message}",
                source.Id,
                manifestPath,
                entryId));
        }
    }

    private static IEnumerable<SkillCompatibilitySource> DiscoverSources(
        JsonElement parameters,
        List<SkillCompatibilityDiagnostic> diagnostics)
    {
        var sources = new List<SkillCompatibilitySource>();
        var seenRoots = new HashSet<string>(PathComparer);
        var enabledOverrides = ReadSourceEnabledOverrides();
        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var defaultCodexHome = Path.Combine(home, ".codex");
        var configuredCodexHome = Environment.GetEnvironmentVariable("CODEX_HOME")?.Trim();
        var codexHome = string.IsNullOrWhiteSpace(configuredCodexHome) ? defaultCodexHome : configuredCodexHome;

        void AddSource(
            string id,
            string kind,
            string scope,
            string rootPath,
            bool readOnly,
            string displayName,
            bool includeWhenMissing = false,
            IReadOnlySet<string>? excludedTopLevelDirectories = null)
        {
            string fullPath;
            try
            {
                fullPath = CanonicalizeDirectoryPath(rootPath);
            }
            catch (Exception ex)
            {
                diagnostics.Add(new SkillCompatibilityDiagnostic(
                    "skill.source.invalid-path",
                    "warning",
                    $"Skill source path could not be resolved: {ex.Message}",
                    id,
                    rootPath));
                return;
            }

            if (!includeWhenMissing && !Directory.Exists(fullPath))
            {
                return;
            }
            if (!seenRoots.Add(fullPath))
            {
                return;
            }

            // 只有 OpenCowork 本地根默认可用。外部 Codex 包先以只读、禁用状态呈现，
            // 必须经过 source-set-enabled 的显式确认，避免首次扫描就改变 Agent 的可用能力集。
            var enabled = enabledOverrides.TryGetValue(id, out var overridden) ? overridden : !readOnly;
            sources.Add(new SkillCompatibilitySource(
                id,
                kind,
                scope,
                fullPath,
                enabled,
                readOnly,
                displayName,
                excludedTopLevelDirectories ?? EmptyDirectoryNameSet()));
        }

        // ~/.agents/skills is the shared modern root. It is mounted once as writable, never copied
        // into a second Codex source, so existing OpenCowork skills and Codex-compatible packages agree.
        AddSource(
            "opencowork-local",
            "opencowork-local",
            "user",
            GetSharedSkillsRoot(),
            readOnly: false,
            displayName: "OpenCowork local skills",
            includeWhenMissing: true);

        var canonicalDefaultCodexHome = CanonicalizeBasePath(defaultCodexHome, defaultCodexHome, diagnostics, "codex-user");
        var canonicalConfiguredCodexHome = CanonicalizeBasePath(
            codexHome,
            canonicalDefaultCodexHome,
            diagnostics,
            "codex-legacy");
        AddSource(
            "codex-system",
            "codex-system",
            "system",
            Path.Combine(canonicalConfiguredCodexHome, "skills", ".system"),
            readOnly: true,
            displayName: "Codex system skills");
        AddSource(
            "codex-user",
            "codex-user",
            "user",
            Path.Combine(canonicalDefaultCodexHome, "skills"),
            readOnly: true,
            displayName: "Codex user skills",
            excludedTopLevelDirectories: SystemDirectoryNameSet());
        if (!string.Equals(canonicalConfiguredCodexHome, canonicalDefaultCodexHome, PathComparison))
        {
            AddSource(
                "codex-legacy",
                "codex-legacy",
                "user",
                Path.Combine(canonicalConfiguredCodexHome, "skills"),
                readOnly: true,
                displayName: "Codex legacy skills",
                excludedTopLevelDirectories: SystemDirectoryNameSet());
        }

        // 插件缓存中的 skills 目录可能只是依赖或示例，并非声明式 Codex Skill 来源；
        // 兼容层不扫描该树，防止跨插件递归把无关目录暴露给 Agent。
        foreach (var adminRoot in GetAdminSystemRoots())
        {
            AddSource(
                $"codex-system-{ShortHash(adminRoot)}",
                "codex-system",
                "admin",
                adminRoot,
                readOnly: true,
                displayName: "Codex managed system skills");
        }

        foreach (var projectRoot in FindProjectSkillRoots(parameters, diagnostics))
        {
            AddSource(
                $"codex-project-{ShortHash(projectRoot)}",
                "codex-project",
                "repo",
                projectRoot,
                readOnly: true,
                displayName: $"Project skills ({Path.GetFileName(Path.GetDirectoryName(projectRoot) ?? projectRoot)})");
        }

        return sources;
    }

    private static JsonArray BuildDependencyNodes(IEnumerable<SkillCompatibilityDependency> dependencies)
    {
        var result = new JsonArray();
        foreach (var dependency in dependencies)
        {
            result.Add((JsonNode?)BuildDependencyNode(dependency));
        }
        return result;
    }

    private static JsonArray BuildDependencyStatusNodes(
        IEnumerable<SkillCompatibilityDependency> dependencies,
        string packagePath,
        IReadOnlySet<string> knownTools,
        IReadOnlySet<string> knownMcp,
        out bool hasBlockingDependency)
    {
        var result = new JsonArray();
        hasBlockingDependency = false;
        foreach (var dependency in dependencies)
        {
            var (available, message) = CheckDependency(dependency, packagePath, knownTools, knownMcp);
            var blocking = !available;
            hasBlockingDependency |= blocking;
            var status = new JsonObject
            {
                ["dependency"] = BuildDependencyNode(dependency),
                ["available"] = available,
                ["blocking"] = blocking
            };
            if (!string.IsNullOrWhiteSpace(message))
            {
                status["message"] = message;
            }
            result.Add((JsonNode?)status);
        }
        return result;
    }

    private static JsonObject BuildDependencyNode(SkillCompatibilityDependency dependency)
    {
        var result = new JsonObject
        {
            ["kind"] = dependency.Kind,
            ["value"] = dependency.Value
        };
        if (!string.IsNullOrWhiteSpace(dependency.Description))
        {
            result["description"] = dependency.Description;
        }
        if (!string.IsNullOrWhiteSpace(dependency.Transport))
        {
            result["transport"] = dependency.Transport;
        }
        if (!string.IsNullOrWhiteSpace(dependency.Command))
        {
            result["command"] = dependency.Command;
        }
        if (!string.IsNullOrWhiteSpace(dependency.Url))
        {
            result["url"] = dependency.Url;
        }
        return result;
    }

    private static JsonObject BuildPolicyNode(SkillCompatibilityPolicy policy)
    {
        var products = new JsonArray();
        foreach (var product in policy.Products)
        {
            products.Add((JsonNode?)JsonValue.Create(product));
        }
        var result = new JsonObject { ["products"] = products };
        if (policy.AllowImplicitInvocation.HasValue)
        {
            result["allowImplicitInvocation"] = policy.AllowImplicitInvocation.Value;
        }
        return result;
    }

    private static (bool Available, string? Message) CheckDependency(
        SkillCompatibilityDependency dependency,
        string packagePath,
        IReadOnlySet<string> knownTools,
        IReadOnlySet<string> knownMcp)
    {
        switch (dependency.Kind.Trim().ToLowerInvariant())
        {
            case "command":
            {
                var command = string.IsNullOrWhiteSpace(dependency.Command) ? dependency.Value : dependency.Command;
                try
                {
                    return CommandExists(command, packagePath)
                        ? (true, null)
                        : (false, $"Command \"{command}\" was not found without executing or installing it.");
                }
                catch (Exception ex) when (ex is ArgumentException or IOException or UnauthorizedAccessException or NotSupportedException)
                {
                    // 外部元数据不可信；路径格式异常只能让该依赖不可用，不能把整个技能包从目录中吞掉。
                    return (false, $"Command \"{command}\" could not be preflighted safely: {ex.Message}");
                }
            }
            case "tool":
                if (knownTools.Count == 0)
                {
                    return (false, "No available tool catalog was supplied for dependency preflight.");
                }
                return knownTools.Contains(dependency.Value)
                    ? (true, null)
                    : (false, $"Required tool \"{dependency.Value}\" is unavailable.");
            case "mcp":
                // MCP 动态工具名也能证明对应 server 已经被请求暴露。这样不会因为
                // 上游只传了 mcp__{server}__{tool} 而把可用依赖误判为不可用。
                var hasMcpTool = knownTools.Any(tool => tool.StartsWith(
                    $"mcp__{dependency.Value}__",
                    StringComparison.OrdinalIgnoreCase));
                if (knownMcp.Count == 0 && !hasMcpTool)
                {
                    return (false, "No connected MCP catalog was supplied for dependency preflight.");
                }
                return knownMcp.Contains(dependency.Value) || hasMcpTool
                    ? (true, null)
                    : (false, $"Required MCP dependency \"{dependency.Value}\" is unavailable.");
            default:
                return (false, $"Unsupported dependency type \"{dependency.Kind}\" cannot be preflighted safely.");
        }
    }

    private static bool IsProductCompatible(SkillCompatibilityPolicy? policy)
    {
        if (policy is null || policy.Products.Count == 0)
        {
            return true;
        }
        return policy.Products.Any(product =>
            string.Equals(product, "codex", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(product, "opencowork", StringComparison.OrdinalIgnoreCase) ||
            string.Equals(product, "open-cowork", StringComparison.OrdinalIgnoreCase));
    }

    private static IEnumerable<string> EnumerateSkillManifests(
        SkillCompatibilitySource source,
        List<SkillCompatibilityDiagnostic> diagnostics)
    {
        if (!Directory.Exists(source.RootPath))
        {
            yield break;
        }

        var stack = new Stack<(string Directory, int Depth)>();
        stack.Push((source.RootPath, 0));
        var scannedDirectories = 0;
        var scannedEntries = 0;
        var depthLimitReported = false;
        while (stack.Count > 0)
        {
            var (directory, depth) = stack.Pop();
            scannedDirectories++;
            if (scannedDirectories > MaxSkillDirectoriesPerRoot)
            {
                diagnostics.Add(new SkillCompatibilityDiagnostic(
                    "skill.scan.directory-limit",
                    "warning",
                    "Skill source discovery reached its directory limit and was stopped.",
                    source.Id,
                    directory));
                yield break;
            }

            IEnumerable<string> files;
            IEnumerable<string> directories;
            try
            {
                files = Directory.EnumerateFiles(directory).ToArray();
                directories = Directory.EnumerateDirectories(directory).ToArray();
            }
            catch (Exception ex)
            {
                diagnostics.Add(new SkillCompatibilityDiagnostic(
                    "skill.source.read-failed",
                    "warning",
                    $"Unable to enumerate a skill source directory: {ex.Message}",
                    source.Id,
                    directory));
                continue;
            }

            foreach (var file in files)
            {
                scannedEntries++;
                if (scannedEntries > MaxSkillEntriesPerRoot)
                {
                    diagnostics.Add(new SkillCompatibilityDiagnostic(
                        "skill.scan.entry-limit",
                        "warning",
                        "Skill source discovery reached its entry limit and was stopped.",
                        source.Id,
                        file));
                    yield break;
                }
                if (!string.Equals(Path.GetFileName(file), SkillFileName, StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }
                if (IsReparsePoint(file))
                {
                    diagnostics.Add(new SkillCompatibilityDiagnostic(
                        "skill.path.reparse-point",
                        "warning",
                        "A symlinked SKILL.md was ignored because it could escape the registered source root.",
                        source.Id,
                        file));
                    continue;
                }
                yield return Path.GetFullPath(file);
            }

            foreach (var childDirectory in directories)
            {
                scannedEntries++;
                if (scannedEntries > MaxSkillEntriesPerRoot)
                {
                    diagnostics.Add(new SkillCompatibilityDiagnostic(
                        "skill.scan.entry-limit",
                        "warning",
                        "Skill source discovery reached its entry limit and was stopped.",
                        source.Id,
                        childDirectory));
                    yield break;
                }
                var name = Path.GetFileName(childDirectory);
                if (string.Equals(directory, source.RootPath, PathComparison) &&
                    source.ExcludedTopLevelDirectories.Contains(name))
                {
                    continue;
                }
                // 与 Codex 一致，技能根本身可以是隐藏目录（例如 .system），但其内部的
                // 隐藏目录不参与递归，避免把缓存或包内元目录误识别成技能。
                if (name.StartsWith(".", StringComparison.Ordinal))
                {
                    continue;
                }
                if (IsReparsePoint(childDirectory))
                {
                    diagnostics.Add(new SkillCompatibilityDiagnostic(
                        "skill.path.reparse-point",
                        "warning",
                        "A symlinked skill directory was ignored because it could escape the registered source root.",
                        source.Id,
                        childDirectory));
                    continue;
                }
                if (!IsContainedPath(source.RootPath, childDirectory))
                {
                    diagnostics.Add(new SkillCompatibilityDiagnostic(
                        "skill.path.escape",
                        "error",
                        "A nested source directory escaped the registered root and was ignored.",
                        source.Id,
                        childDirectory));
                    continue;
                }
                if (depth >= MaxSkillDirectoryDepth)
                {
                    if (!depthLimitReported)
                    {
                        depthLimitReported = true;
                        diagnostics.Add(new SkillCompatibilityDiagnostic(
                            "skill.scan.depth-limit",
                            "warning",
                            "Skill source discovery reached its depth limit; deeper directories were ignored.",
                            source.Id,
                            childDirectory));
                    }
                    continue;
                }
                stack.Push((childDirectory, depth + 1));
            }
        }
    }

    private static IEnumerable<string> FindProjectSkillRoots(
        JsonElement parameters,
        List<SkillCompatibilityDiagnostic> diagnostics)
    {
        var requestedWorkingFolder = JsonHelpers.GetString(parameters, "workingFolder") ??
            JsonHelpers.GetString(parameters, "cwd");
        if (string.IsNullOrWhiteSpace(requestedWorkingFolder))
        {
            // 项目来源只能由请求显式指定。SSH 运行会省略本机 workingFolder，若退回
            // Worker 启动目录，开发环境会把宿主项目技能错误混入远端会话快照。
            yield break;
        }

        var workingFolder = requestedWorkingFolder;
        string fullWorkingFolder;
        try
        {
            fullWorkingFolder = Path.GetFullPath(workingFolder);
        }
        catch (Exception ex)
        {
            diagnostics.Add(new SkillCompatibilityDiagnostic(
                "skill.project.invalid-working-folder",
                "warning",
                $"Project skill discovery was skipped because workingFolder is invalid: {ex.Message}",
                Path: workingFolder));
            yield break;
        }

        if (!Directory.Exists(fullWorkingFolder))
        {
            diagnostics.Add(new SkillCompatibilityDiagnostic(
                "skill.project.working-folder-missing",
                "warning",
                "Project skill discovery was skipped because workingFolder does not exist.",
                Path: fullWorkingFolder));
            yield break;
        }

        var projectRoot = FindProjectRoot(fullWorkingFolder);
        foreach (var directory in EnumerateProjectDirectories(projectRoot, fullWorkingFolder))
        {
            // Codex 同时支持项目 .codex/skills 与 .agents/skills。只在项目根到当前 cwd
            // 范围内扫描，避免把磁盘父目录中无关项目的技能意外暴露给当前会话。
            foreach (var relativeRoot in new[]
                     {
                         Path.Combine(".codex", "skills"),
                         Path.Combine(".agents", "skills")
                     })
            {
                var candidate = Path.Combine(directory, relativeRoot);
                if (!Directory.Exists(candidate))
                {
                    continue;
                }

                string canonicalCandidate;
                try
                {
                    canonicalCandidate = CanonicalizeDirectoryPath(candidate);
                }
                catch (Exception ex)
                {
                    diagnostics.Add(new SkillCompatibilityDiagnostic(
                        "skill.project.invalid-source-path",
                        "warning",
                        $"A project skill root was ignored because its path could not be resolved: {ex.Message}",
                        Path: candidate));
                    continue;
                }
                yield return canonicalCandidate;
            }
        }
    }

    private static string FindProjectRoot(string workingFolder)
    {
        for (var current = new DirectoryInfo(workingFolder); current is not null; current = current.Parent)
        {
            // Codex 默认使用 .git 作为项目根标记；工作树中的 .git 既可能是目录，也可能是
            // linked worktree 写出的 gitdir 文件，二者都必须识别。
            var marker = Path.Combine(current.FullName, ".git");
            if (Directory.Exists(marker) || File.Exists(marker))
            {
                return current.FullName;
            }
        }

        // 没有项目标记时与 Codex 一致，仅把当前工作目录视为项目范围。
        return workingFolder;
    }

    private static IEnumerable<string> EnumerateProjectDirectories(string projectRoot, string workingFolder)
    {
        var directories = new List<string>();
        for (var current = new DirectoryInfo(workingFolder); current is not null; current = current.Parent)
        {
            directories.Add(current.FullName);
            if (string.Equals(current.FullName, projectRoot, PathComparison))
            {
                break;
            }
        }

        directories.Reverse();
        return directories;
    }

    private static IEnumerable<string> GetAdminSystemRoots()
    {
        if (OperatingSystem.IsWindows())
        {
            var commonAppData = Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData);
            if (!string.IsNullOrWhiteSpace(commonAppData))
            {
                yield return Path.Combine(commonAppData, "OpenAI", "Codex", "skills");
                yield return Path.Combine(commonAppData, "Codex", "skills");
            }
            yield break;
        }

        yield return Path.Combine(Path.DirectorySeparatorChar.ToString(), "etc", "codex", "skills");
        if (OperatingSystem.IsMacOS())
        {
            yield return Path.Combine(
                Path.DirectorySeparatorChar.ToString(),
                "Library",
                "Application Support",
                "Codex",
                "skills");
        }
    }

    private static IReadOnlySet<string> ReadKnownNames(JsonElement parameters, params string[] propertyNames)
    {
        var result = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var propertyName in propertyNames)
        {
            foreach (var value in JsonHelpers.GetStringArray(parameters, propertyName))
            {
                if (!string.IsNullOrWhiteSpace(value))
                {
                    result.Add(value.Trim());
                }
            }

            if (parameters.ValueKind != JsonValueKind.Object || !parameters.TryGetProperty(propertyName, out var property) ||
                property.ValueKind != JsonValueKind.Array)
            {
                continue;
            }
            foreach (var item in property.EnumerateArray())
            {
                if (item.ValueKind == JsonValueKind.Object)
                {
                    var name = JsonHelpers.GetString(item, "name") ?? JsonHelpers.GetString(item, "id");
                    if (!string.IsNullOrWhiteSpace(name))
                    {
                        result.Add(name.Trim());
                    }
                }
            }
        }
        return result;
    }

    private static bool CommandExists(string command, string packagePath)
    {
        var executable = ExtractExecutable(command);
        if (string.IsNullOrWhiteSpace(executable))
        {
            return false;
        }

        if (Path.IsPathRooted(executable))
        {
            // 依赖声明来自外部技能包，预检只能检查包内相对路径或 PATH，不能借此探测宿主任意绝对路径。
            return false;
        }
        if (executable.Contains(Path.DirectorySeparatorChar) || executable.Contains(Path.AltDirectorySeparatorChar))
        {
            var candidate = Path.GetFullPath(Path.Combine(packagePath, executable));
            return IsContainedPath(packagePath, candidate) && File.Exists(candidate);
        }

        var path = Environment.GetEnvironmentVariable("PATH");
        if (string.IsNullOrWhiteSpace(path))
        {
            return false;
        }
        var extensions = OperatingSystem.IsWindows()
            ? (Environment.GetEnvironmentVariable("PATHEXT") ?? ".COM;.EXE;.BAT;.CMD")
                .Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            : [string.Empty];
        foreach (var directory in path.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            foreach (var extension in extensions)
            {
                if (File.Exists(Path.Combine(directory, executable + extension)))
                {
                    return true;
                }
            }
        }
        return false;
    }

    private static string ExtractExecutable(string command)
    {
        var value = command.Trim();
        if (value.Length == 0)
        {
            return string.Empty;
        }
        if (value[0] == '"')
        {
            var closingQuote = value.IndexOf('"', 1);
            return closingQuote > 1 ? value[1..closingQuote] : string.Empty;
        }
        var separator = value.IndexOfAny([' ', '\t']);
        return separator < 0 ? value : value[..separator];
    }

    private static void ApplyDisplayNames(IEnumerable<SkillCompatibilityEntry> entries)
    {
        foreach (var group in entries.GroupBy(entry => entry.Name, StringComparer.OrdinalIgnoreCase))
        {
            if (group.Count() <= 1)
            {
                continue;
            }
            foreach (var entry in group)
            {
                entry.Node["displayName"] = $"{entry.Source.DisplayName}: {entry.Name}";
            }
        }
    }

    private static JsonObject BuildSnapshotNode(SkillCompatibilityCatalogBuild build)
    {
        var entries = new JsonArray();
        foreach (var entry in build.Entries
                     .OrderBy(entry => ScopeRank(entry.Source.Scope))
                     .ThenBy(entry => entry.Name, StringComparer.OrdinalIgnoreCase)
                     .ThenBy(entry => entry.Id, StringComparer.Ordinal))
        {
            entries.Add((JsonNode?)entry.Node);
        }
        return new JsonObject
        {
            ["version"] = ProtocolVersion,
            ["revision"] = BuildRevision(build),
            ["generatedAt"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            ["entries"] = entries,
            ["diagnostics"] = BuildDiagnosticArray(build.Diagnostics)
        };
    }

    private static JsonObject BuildDiscoveryReportNode(SkillCompatibilityCatalogBuild build)
    {
        var sources = new JsonArray();
        foreach (var source in build.Sources.OrderBy(source => source.Id, StringComparer.Ordinal))
        {
            sources.Add((JsonNode?)BuildSourceNode(source));
        }
        var fingerprint = CalculateHash(string.Join(
            "\n",
            build.Sources.OrderBy(source => source.Id, StringComparer.Ordinal)
                .Select(source => $"{source.Id}\0{source.RootPath}\0{source.Enabled}")));
        return new JsonObject
        {
            ["sources"] = sources,
            ["diagnostics"] = BuildDiagnosticArray(build.Diagnostics),
            ["detectedAt"] = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            ["fingerprint"] = fingerprint
        };
    }

    private static JsonObject BuildSourceNode(SkillCompatibilitySource source)
    {
        return new JsonObject
        {
            ["id"] = source.Id,
            ["kind"] = source.Kind,
            ["scope"] = source.Scope,
            ["rootPath"] = source.RootPath,
            ["enabled"] = source.Enabled,
            ["readOnly"] = source.ReadOnly,
            ["displayName"] = source.DisplayName
        };
    }

    private static JsonArray BuildDiagnosticArray(IEnumerable<SkillCompatibilityDiagnostic> diagnostics)
    {
        var result = new JsonArray();
        foreach (var diagnostic in diagnostics)
        {
            var item = new JsonObject
            {
                ["code"] = diagnostic.Code,
                ["severity"] = diagnostic.Severity,
                ["message"] = diagnostic.Message
            };
            if (!string.IsNullOrWhiteSpace(diagnostic.SourceId))
            {
                item["sourceId"] = diagnostic.SourceId;
            }
            if (!string.IsNullOrWhiteSpace(diagnostic.Path))
            {
                item["path"] = diagnostic.Path;
            }
            if (!string.IsNullOrWhiteSpace(diagnostic.EntryId))
            {
                item["entryId"] = diagnostic.EntryId;
            }
            result.Add((JsonNode?)item);
        }
        return result;
    }

    private static string BuildRevision(SkillCompatibilityCatalogBuild build)
    {
        var lines = build.Sources
            .OrderBy(source => source.Id, StringComparer.Ordinal)
            .Select(source => $"source\0{source.Id}\0{source.RootPath}\0{source.Enabled}")
            .Concat(build.Entries
                .OrderBy(entry => entry.Id, StringComparer.Ordinal)
                .Select(entry =>
                    $"entry\0{entry.Id}\0{entry.Node["contentHash"]}\0{entry.Node["enabled"]}\0" +
                    $"{entry.Node["callable"]}\0{entry.Node["promptVisible"]}"));
        return CalculateHash(string.Join('\n', lines));
    }

    private static int ScopeRank(string scope)
    {
        return scope switch
        {
            "repo" => 0,
            "user" => 1,
            "system" => 2,
            "admin" => 3,
            _ => 4
        };
    }

    private static Dictionary<string, bool> ReadSourceEnabledOverrides()
    {
        var root = ConfigStore.ReadRootSnapshot();
        if (!root.TryGetPropertyValue(CompatibilityConfigKey, out var stateNode) || stateNode is not JsonObject state ||
            !state.TryGetPropertyValue("sources", out var sourceNode) || sourceNode is not JsonObject sourceStates)
        {
            return new Dictionary<string, bool>(StringComparer.Ordinal);
        }

        var result = new Dictionary<string, bool>(StringComparer.Ordinal);
        foreach (var item in sourceStates)
        {
            if (item.Value is JsonObject sourceState && sourceState["enabled"] is JsonValue enabledValue &&
                enabledValue.TryGetValue<bool>(out var enabled))
            {
                result[item.Key] = enabled;
            }
            else if (item.Value is JsonValue legacyEnabledValue && legacyEnabledValue.TryGetValue<bool>(out var legacyEnabled))
            {
                // 兼容早期仅保存布尔值的草案格式，写回时统一为带版本的对象。
                result[item.Key] = legacyEnabled;
            }
        }
        return result;
    }

    private static void WriteSourceEnabledOverrides(IReadOnlyDictionary<string, bool> overrides)
    {
        var sources = new JsonObject();
        foreach (var item in overrides.OrderBy(item => item.Key, StringComparer.Ordinal))
        {
            sources[item.Key] = new JsonObject { ["enabled"] = item.Value };
        }
        ConfigStore.SetValue(CompatibilityConfigKey, new JsonObject
        {
            ["version"] = ProtocolVersion,
            ["sources"] = sources
        });
    }

    private static void EnsurePackageIsContained(SkillCompatibilityEntry entry)
    {
        if (!Directory.Exists(entry.PackagePath) || !File.Exists(entry.ManifestPath) ||
            !IsContainedPath(entry.Source.RootPath, entry.PackagePath) ||
            !IsContainedPath(entry.Source.RootPath, entry.ManifestPath))
        {
            throw new InvalidOperationException("Skill package is no longer contained by its source root");
        }
        if (IsReparsePoint(entry.PackagePath) || IsReparsePoint(entry.ManifestPath))
        {
            throw new InvalidOperationException("Skill packages containing a source symlink cannot be forked safely");
        }
    }

    private static void CopyPackageTree(string sourceRoot, string targetRoot)
    {
        if (Directory.Exists(targetRoot) || File.Exists(targetRoot))
        {
            throw new InvalidOperationException("Fork staging target already exists");
        }

        var stack = new Stack<(string Source, string Target)>();
        stack.Push((sourceRoot, targetRoot));
        while (stack.Count > 0)
        {
            var (sourceDirectory, targetDirectory) = stack.Pop();
            if (IsReparsePoint(sourceDirectory))
            {
                throw new InvalidOperationException("Fork refuses directory reparse points to preserve the source boundary");
            }
            Directory.CreateDirectory(targetDirectory);

            IEnumerable<string> files;
            IEnumerable<string> directories;
            try
            {
                files = Directory.EnumerateFiles(sourceDirectory).ToArray();
                directories = Directory.EnumerateDirectories(sourceDirectory).ToArray();
            }
            catch (Exception ex)
            {
                throw new InvalidOperationException($"Unable to enumerate skill package while forking: {ex.Message}", ex);
            }

            foreach (var sourceFile in files)
            {
                if (IsReparsePoint(sourceFile))
                {
                    throw new InvalidOperationException("Fork refuses file reparse points to preserve the source boundary");
                }
                var relative = Path.GetRelativePath(sourceRoot, sourceFile);
                var targetFile = ResolvePathUnderRoot(targetRoot, relative);
                Directory.CreateDirectory(Path.GetDirectoryName(targetFile)!);
                CopyForkFile(sourceFile, targetFile);
            }

            foreach (var sourceDirectoryChild in directories)
            {
                if (IsReparsePoint(sourceDirectoryChild))
                {
                    throw new InvalidOperationException("Fork refuses directory reparse points to preserve the source boundary");
                }
                var relative = Path.GetRelativePath(sourceRoot, sourceDirectoryChild);
                var targetDirectoryChild = ResolvePathUnderRoot(targetRoot, relative);
                stack.Push((sourceDirectoryChild, targetDirectoryChild));
            }
        }
    }

    private static void CopyForkFile(string sourceFile, string targetFile)
    {
        File.Copy(sourceFile, targetFile, overwrite: false);
        if (OperatingSystem.IsWindows())
        {
            return;
        }

        try
        {
            // fork 的目标会落到用户可编辑目录，不能照搬只读位；但脚本的执行位是包行为
            // 的一部分，丢失后会让原本可运行的 Codex skill 在本地悄悄失效。
            const UnixFileMode executeMask =
                UnixFileMode.UserExecute | UnixFileMode.GroupExecute | UnixFileMode.OtherExecute;
            var sourceMode = File.GetUnixFileMode(sourceFile);
            var targetMode = File.GetUnixFileMode(targetFile);
            File.SetUnixFileMode(targetFile, (targetMode & ~executeMask) | (sourceMode & executeMask));
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or PlatformNotSupportedException)
        {
            throw new InvalidOperationException(
                $"Fork could not preserve executable permission for {sourceFile}: {ex.Message}",
                ex);
        }
    }

    private static void TryDeleteForkStage(string sharedRoot, string stagePath)
    {
        try
        {
            if (Directory.Exists(stagePath) && IsContainedPath(sharedRoot, stagePath))
            {
                Directory.Delete(stagePath, recursive: true);
            }
        }
        catch (Exception ex)
        {
            WorkerLog.Warn($"skills fork cleanup failed error={ex.GetType().Name}: {ex.Message}");
        }
    }

    private static bool IsSafeForkTargetName(string value)
    {
        return !string.IsNullOrWhiteSpace(value) &&
            !Path.IsPathRooted(value) &&
            !value.Contains(Path.DirectorySeparatorChar) &&
            !value.Contains(Path.AltDirectorySeparatorChar) &&
            value is not "." and not ".." &&
            (!OperatingSystem.IsWindows() || (!value.EndsWith(' ') && !value.EndsWith('.'))) &&
            value.IndexOfAny(Path.GetInvalidFileNameChars()) < 0;
    }

    private static string ResolvePathUnderRoot(string root, string relativePath)
    {
        var fullRoot = Path.GetFullPath(root);
        var target = Path.GetFullPath(Path.Combine(fullRoot, relativePath));
        if (!IsContainedPath(fullRoot, target))
        {
            throw new InvalidOperationException("Path escapes the skill root");
        }
        return target;
    }

    private static bool IsContainedPath(string root, string candidate)
    {
        try
        {
            // TrimEndingDirectorySeparator 会保留驱动器和 POSIX 根目录，不能用 TrimEnd 把 C:\\ 或 / 截成相对路径。
            var fullRoot = Path.TrimEndingDirectorySeparator(Path.GetFullPath(root));
            var fullCandidate = Path.GetFullPath(candidate);
            if (string.Equals(fullRoot, fullCandidate, PathComparison))
            {
                return true;
            }
            var relative = Path.GetRelativePath(fullRoot, fullCandidate);
            return relative != ".." &&
                !relative.StartsWith($"..{Path.DirectorySeparatorChar}", StringComparison.Ordinal) &&
                !relative.StartsWith($"..{Path.AltDirectorySeparatorChar}", StringComparison.Ordinal) &&
                !Path.IsPathRooted(relative);
        }
        catch
        {
            return false;
        }
    }

    private static string? NormalizeRelativePackagePath(string relativePath)
    {
        if (string.IsNullOrWhiteSpace(relativePath) || relativePath == ".")
        {
            return ".";
        }
        if (Path.IsPathRooted(relativePath) || relativePath == ".." ||
            relativePath.StartsWith($"..{Path.DirectorySeparatorChar}", StringComparison.Ordinal) ||
            relativePath.StartsWith($"..{Path.AltDirectorySeparatorChar}", StringComparison.Ordinal))
        {
            return null;
        }
        return relativePath.Replace(Path.DirectorySeparatorChar, '/').Replace(Path.AltDirectorySeparatorChar, '/');
    }

    private static bool IsReparsePoint(string path)
    {
        try
        {
            return (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0;
        }
        catch
        {
            return true;
        }
    }

    private static string CanonicalizeDirectoryPath(string path)
    {
        var fullPath = Path.GetFullPath(path);
        if (!Directory.Exists(fullPath))
        {
            return fullPath;
        }
        try
        {
            var resolved = new DirectoryInfo(fullPath).ResolveLinkTarget(returnFinalTarget: true);
            return resolved is null ? fullPath : Path.GetFullPath(resolved.FullName);
        }
        catch
        {
            // 解析目录链接失败时保留绝对路径；后续递归扫描仍会拒绝内部 reparse point。
            return fullPath;
        }
    }

    private static string CanonicalizeBasePath(
        string path,
        string fallback,
        List<SkillCompatibilityDiagnostic> diagnostics,
        string sourceId)
    {
        try
        {
            return CanonicalizeDirectoryPath(path);
        }
        catch (Exception ex)
        {
            diagnostics.Add(new SkillCompatibilityDiagnostic(
                "skill.source.invalid-path",
                "warning",
                $"Configured Codex home could not be resolved and was ignored: {ex.Message}",
                sourceId,
                path));
            return Path.GetFullPath(fallback);
        }
    }

    private static string GetSharedSkillsRoot()
    {
        return Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
            ".agents",
            "skills");
    }

    private static IReadOnlySet<string> EmptyDirectoryNameSet()
    {
        return new HashSet<string>(StringComparer.OrdinalIgnoreCase);
    }

    private static IReadOnlySet<string> SystemDirectoryNameSet()
    {
        return new HashSet<string>([".system"], StringComparer.OrdinalIgnoreCase);
    }

    private static string ShortHash(string value)
    {
        return CalculateHash(Path.GetFullPath(value))[..16];
    }

    private static string CalculateHash(string value)
    {
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value))).ToLowerInvariant();
    }

    private static JsonObject Mutation(bool success, string? error)
    {
        var result = new JsonObject { ["success"] = success };
        if (!string.IsNullOrWhiteSpace(error))
        {
            result["error"] = error;
        }
        return result;
    }

    private static WorkerResponse ToResponse(JsonNode node)
    {
        return WorkerResponse.RawJson(node.ToJsonString());
    }
}
