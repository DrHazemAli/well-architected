public sealed class Notifier
{
    public void Send(IMailer mailer, string to)
    {
        try { mailer.Send(to); }
        catch (SmtpException ex) when (ex.StatusCode == 450) { /* allow-swallow: retried by the outbox */ }
        catch (Exception) { }
    }
}
