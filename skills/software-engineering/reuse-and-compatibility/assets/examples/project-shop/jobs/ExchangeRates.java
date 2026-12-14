// Example input for reuse_scan.py (read as text). Converts amounts with daily exchange rates.
import java.math.BigDecimal;
import java.util.Map;

public class ExchangeRates {
    private final Map<String, BigDecimal> ratesToUsd;

    public ExchangeRates(Map<String, BigDecimal> ratesToUsd) {
        this.ratesToUsd = ratesToUsd;
    }

    public BigDecimal convertCurrency(BigDecimal amount, String from) {
        return amount.multiply(ratesToUsd.get(from));
    }
}
