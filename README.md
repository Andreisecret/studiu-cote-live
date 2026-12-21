# Cote live la fotbal: Unibet, Polymarket și Kalshi

Am testat dacă merită să cumperi pe Polymarket sau Kalshi când prețul pare prea mic față de cotele Unibet FR. Din 500 de meciuri, 478 au avut cote live comparabile pe cel puțin una dintre burse. **Strategia a pierdut bani la toate cele trei întârzieri, chiar înainte de costuri.**

| Timp de la semnal | Meciuri cu intrări | Intrări | Câștigătoare | Brut (USD) | Net (USD) | ROI net |
|---|---:|---:|---:|---:|---:|---:|
| 5 s | 251 | 341 | 41 | −208,38 | −269,89 | −39,70% |
| 10 s | 210 | 288 | 27 | −216,69 | −267,71 | −49,79% |
| 20 s | 161 | 207 | 16 | −185,23 | −221,66 | −58,08% |

La 5 secunde, cotele Unibet fără marjă indicau o probabilitate medie de câștig de 27,04%. Prețul mediu pe bursă implica 18,13%. În realitate, au câștigat doar 41 din 341 de selecții (12,02%).

## Cum am testat

Am urmărit piețele 1X2 între 17 octombrie și 14 decembrie 2026. Pentru fiecare meci și bursă, am luat primul preț cu cel puțin 5 puncte procentuale sub probabilitatea estimată din cotele Unibet, cu minimum 2 puncte rămase după costuri. Am reverificat condițiile separat după 5, 10 și 20 de secunde.

Am simulat cumpărarea a 10 contracte pe poziție, păstrate până la finalul meciului. Am inclus comisioanele bursei și 0,01 USD pe contract pentru execuție. La 5 secunde, am exclus 154 din 787 de semnale fiindcă limita disponibilă era insuficientă sau necunoscută. Limitele istorice nu garantează execuția unui ordin real.

[Studiu PDF](articol/studiu.pdf) · [Rezultate JSON](rezultate/nisa-500.json) · [Reproducerea studiului](documentatie/REPRODUCERE.md)

Pentru raportul interactiv, descarcă proiectul și deschide `rezultate/index.html` în browser. Cu Node.js 26+ poți verifica rezultatele agregate prin `npm run verify`. Datele brute nu sunt incluse.
