using System.Text.Json.Serialization;

internal sealed class PetDreamRow
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("created_at")]
    public long CreatedAt { get; set; }

    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    [JsonPropertyName("creative_prompt")]
    public string CreativePrompt { get; set; } = string.Empty;

    [JsonPropertyName("effective_prompt")]
    public string EffectivePrompt { get; set; } = string.Empty;

    [JsonPropertyName("keywords_json")]
    public string KeywordsJson { get; set; } = "[]";

    [JsonPropertyName("theme_id")]
    [JsonIgnore(Condition = JsonIgnoreCondition.Never)]
    public string? ThemeId { get; set; }

    [JsonPropertyName("theme_label")]
    [JsonIgnore(Condition = JsonIgnoreCondition.Never)]
    public string? ThemeLabel { get; set; }

    [JsonPropertyName("dream_text")]
    public string DreamText { get; set; } = string.Empty;

    [JsonPropertyName("sleep_talk")]
    public string SleepTalk { get; set; } = string.Empty;

    [JsonPropertyName("emotion")]
    [JsonIgnore(Condition = JsonIgnoreCondition.Never)]
    public string? Emotion { get; set; }

    [JsonPropertyName("self_appears")]
    [JsonIgnore(Condition = JsonIgnoreCondition.Never)]
    public int? SelfAppears { get; set; }

    [JsonPropertyName("image_file_name")]
    [JsonIgnore(Condition = JsonIgnoreCondition.Never)]
    public string? ImageFileName { get; set; }
}

internal sealed record PetDreamPage(
    [property: JsonPropertyName("total")] long Total,
    [property: JsonPropertyName("rows")] List<PetDreamRow> Rows);

internal sealed record PetDreamMutationResult(
    bool Success,
    int Changed,
    string? Error);
