# Cât valorează diferența față de Unibet?

Am comparat cotele live Unibet FR cu prețurile de pe Polymarket și Kalshi în 500 de meciuri de fotbal. Am găsit prețuri comparabile în 478 de meciuri. **Cumpărarea rezultatului aparent mai ieftin a pierdut bani la toate cele trei întârzieri, chiar înainte de comisioane.**

| Intrare după semnal | Meciuri cu intrări | Poziții | Câștigătoare | Net (USD) | Randament |
|---|---:|---:|---:|---:|---:|
| 5 s | 251 | 341 | 41 | −269,89 | −39,70% |
| 10 s | 210 | 288 | 27 | −267,71 | −49,79% |
| 20 s | 161 | 207 | 16 | −221,66 | −58,08% |

Am simulat 10 contracte pe poziție, păstrate până la final. La 5 secunde, am fi plătit 679,89 USD și am fi încasat 410 USD.

## Dacă vindem mai devreme?

Cu intrare după 0,5 s și țintă de 5%, profitul aparent de 66,37 USD depindea de vânzarea la primul preț afișat peste țintă. Istoricul nu confirmă cumpărători la acel preț. Dacă încasăm exact 5% la aceleași atingeri, pierdem 61,94 USD. După filtrarea cotațiilor 1X2, toate cele 100 de reguli de ieșire au pierdut bani.

## Dacă luăm poziția opusă?

Am verificat direct contractele „Nu” de pe Polymarket. Cu ordine maker valabile 30 s, o singură tranzacție ar fi permis intrarea. Cu ordine taker, am găsit volum la intrare în două meciuri. **Toate cele 208 combinații taker care păreau profitabile depind de vânzări întârziate.** Datele sunt prea rare pentru o estimare credibilă a randamentului.

[Studiu PDF, 10 pagini](articol/studiu.pdf) · [Citește pe GitHub](articol/README.md) · [Strategia directă](rezultate/direct/) · [Contractele „Nu”](rezultate/invers/)

Pentru comparații interactive, descarcă proiectul și deschide `rezultate/index.html` în browser. Cu Node.js 26+, `npm run check` rulează testele și verifică agregatele offline. [Ghidul de reproducere](documentatie/REPRODUCERE.md) descrie arhivele necesare pentru recalculare. Toate tranzacțiile sunt simulate.
