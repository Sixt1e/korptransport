using System.Text;
using System.Text.Json;

namespace CorpTransport.Api.Services;

public class WebhookService(IHttpClientFactory httpFactory, ILogger<WebhookService> log)
{
    public async Task SendAsync(IReadOnlyList<(string Url, string Method)> endpoints, object payload)
    {
        if (endpoints.Count == 0) return;
        var json = JsonSerializer.Serialize(payload);
        var client = httpFactory.CreateClient("webhooks");
        foreach (var (url, method) in endpoints)
        {
            try
            {
                using var request = new HttpRequestMessage(
                    string.Equals(method, "GET", StringComparison.OrdinalIgnoreCase) ? HttpMethod.Get : HttpMethod.Post, url);
                if (!string.Equals(method, "GET", StringComparison.OrdinalIgnoreCase))
                    request.Content = new StringContent(json, Encoding.UTF8, "application/json");
                using var response = await client.SendAsync(request);
                if (!response.IsSuccessStatusCode) log.LogWarning("Webhook {Url} вернул {Status}", url, (int)response.StatusCode);
            }
            catch (Exception ex)
            {
                log.LogWarning(ex, "Не удалось отправить webhook на {Url}", url);
            }
        }
    }
}
