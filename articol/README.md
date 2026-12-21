# Când o cotă pare prea mică

**Un test pe 500 de meciuri de fotbal live** · 21 decembrie 2026  
[Versiune PDF](studiu.pdf) · [Rezultate agregate](../rezultate/nisa-500.json) · [Reproducere](../documentatie/REPRODUCERE.md)

## Rezumat

Într-un prim test, pe 35 de partide, cumpărarea unui rezultat pe Polymarket sau Kalshi la 10 secunde după apariția unei diferențe față de Unibet FR a adus un randament simulat de **+110,88%**. Aproape tot câștigul venea din două remize. Am fixat regula și am verificat-o pe alte 500 de meciuri. La aceeași întârziere, randamentul a fost **−49,79%**. Și variantele la 5 și 20 de secunde au pierdut bani, inclusiv înainte de costuri.

## De unde vine pierderea

La 5 secunde, pentru cele 341 de poziții simulate, probabilitatea medie dedusă din cotele Unibet era 27,04%. Pe bursă, prețul mediu era echivalentul unei probabilități de 18,13%. Doar 41 de selecții au câștigat, adică 12,02%. Chiar și prețul mai mic de pe bursă a fost, în medie, prea mare pentru aceste selecții.

| Întârziere | Meciuri cu intrări | Intrări | Pe plus | Brut | Net | Randament | Interval 95% |
|---|---:|---:|---:|---:|---:|---:|---:|
| 5 s | 251 | 341 | 41 | −208,38 | −269,89 | −39,70% | −59,2% … −19,0% |
| 10 s | 210 | 288 | 27 | −216,69 | −267,71 | −49,79% | −69,7% … −27,7% |
| 20 s | 161 | 207 | 16 | −185,23 | −221,66 | −58,08% | −78,1% … −36,7% |

Brutul și netul sunt exprimate în unități de plată de 1 USD. Randamentul este rezultatul net împărțit la suma cheltuită, inclusiv costurile. Fiecare întârziere folosește aceleași semnale inițiale, dar poate accepta alte poziții. Rezultatele se suprapun. Diferența dintre rânduri nu măsoară izolat efectul așteptării.

## Selecția meciurilor

Am folosit istoricul [OddsPapi](https://oddspapi.io/en/docs/get-historical-odds) și rezultatele [Football-Data](https://www.football-data.co.uk/data.php). Lotul principal acoperă 17 octombrie – 14 decembrie 2026. Am inclus 283 de meciuri din Championship, 2. Bundesliga și LaLiga 2, plus 217 din primele divizii ale Belgiei, Greciei, Scoției și Turciei.

Am exclus pilotul și am ordonat meciurile eligibile după ora programată, de la cele mai recente, apoi după identificator. Am păstrat primele 500, inclusiv 22 fără prețuri live comparabile. În 470 de partide am putut compara Unibet cu fiecare bursă în cursul meciului. Am asociat rezultatul final după competiție, ordinea echipelor și ora UTC exactă. Separarea de pilot este pe meciuri. Perioadele calendaristice se suprapun.

## Regula testată

1. De la începutul efectiv al meciului, verificăm la fiecare 40 de secunde piața 1X2 în timp regulamentar. Cerem trei rezultate active. Probabilitatea de referință pentru fiecare rezultat este inversul cotei sale Unibet împărțit la suma celor trei inverse.
2. Pentru fiecare meci și bursă reținem primul preț cu cel puțin 5 puncte procentuale sub referință și minimum 2 puncte rămase după costuri. Unibet este singura casă de referință.
3. La 5, 10 sau 20 de secunde după semnal, folosim numai datele disponibile până atunci. Cerem o publicare nouă la bursă, reverificăm pragurile și verificăm limita monetară la ambele citiri. O publicare poate schimba numai limita. În joc admitem cel mult 90 s vechime la Unibet, 30 s pe bursă și 40 s decalaj între surse.
4. Simulăm cumpărarea a 10 contracte, păstrate până la final. Un contract câștigător plătește o unitate. La prețul `p` și cantitatea `N`, comisionul estimat este `N × p × (1 − p) × k`. Folosim `k = 0,05` pe [Polymarket](https://docs.polymarket.com/trading/fees) și `k = 0,07` pe [Kalshi](https://kalshi.com/docs/kalshi-fee-schedule.pdf), cu multiplicatorul de bază și rotunjire conservatoare la cent pe ordin pentru Kalshi. Adăugăm un cent pe contract pentru execuție nefavorabilă.

Un calcul separat a reverificat prețurile, limitele și rezultatele la momentele de intrare. Pentru intervalele de 95% am reeșantionat de 5.000 de ori meciurile cu poziții, păstrând împreună ambele burse. Intervalele sunt descriptive și nu ajustează selecția dintre cele trei întârzieri.

## Lichiditate și sensibilitate

[Limita monetară](https://oddspapi.io/blog/betting-limits-api-stake-sizing/) reprezintă suma disponibilă la primul nivel al bursei. La 5 secunde, 154 dintre cele 787 de semnale au fost respinse pentru limită insuficientă sau necunoscută. Alte 292 au fost respinse din cauza prețului, a lipsei unei actualizări sau a unei piețe incomplete. Încasările și costurile includ doar cele 341 de intrări acceptate.

| Condiții | 5 s | 10 s | 20 s |
|---|---:|---:|---:|
| 10 contracte | −39,70% | −49,79% | −58,08% |
| 50 de contracte | −37,45% | −53,12% | −65,99% |
| 100 de contracte | −36,90% | −53,50% | −64,13% |
| 10 contracte, doar 25% din limită | −39,29% | −52,62% | −66,79% |
| 10 contracte, preț acceptabil timp de 2 s | −29,64% | −47,64% | −58,47% |
| Maximum o intrare pe meci | −39,99% | −48,73% | −53,41% |

Am extins colectarea la 530 de partide pentru a obține 500 cu comparații live pe ambele burse. În acest subset, randamentele au fost **−42,33%, −51,31% și −56,97%**. Cele două loturi au 470 de meciuri comune. Verificarea arată cât contează acoperirea și nu reprezintă o replicare independentă.

## Limite și concluzie

La 5 secunde, doar 12 dintre cele 341 de intrări aveau toate cotele Unibet republicate după semnal. O explicație posibilă este că bursa reacționase deja la o schimbare din joc. Fără un jurnal al evenimentelor de pe teren sincronizat cu sursele, nu putem stabili cauza.

[Arhiva păstrează suma de la primul nivel](https://oddspapi.io/blog/nfl-prediction-market-liquidity/), fără istoricul complet al ordinelor. Nu putem confirma execuția reală, poziția în coadă sau regulile fiecărui contract. Nu am inclus schimb valutar, transferuri sau impozite.

Pentru meciurile și pragurile testate, diferența față de o singură casă nu a identificat cumpărări profitabile. Pierderile brute arată că reducerea comisioanelor, singură, nu ar fi salvat strategia.