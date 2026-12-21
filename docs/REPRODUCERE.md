# Reproducerea studiului 1X2

Rulează comenzile din rădăcina depozitului, cu Node.js 26 și npm. Codul folosește suportul pentru TypeScript și SQLite inclus în Node.js. Datele brute și cheile rămân locale.

## Verificarea rezultatelor publicate

```sh
npm test
npm run verify
npm run dashboard
```

Aceste comenzi funcționează offline. Ele testează codul, verifică agregatele publicate și regenerează `results/index.html`. Testele care depind de arhive locale opționale se omit când acestea lipsesc.

## Recalcularea din arhive proprii

Ai nevoie de acces la [Football-Data 2026/27](https://www.football-data.co.uk/mmz4281/2627/data.zip) și de un cont gratuit [OddsPapi](https://oddspapi.io/) cu istoric pentru `unibet.fr`, `kalshi` și `polymarket`. Setează variabila de mediu `ODDSPAPI_KEY` sau copiază `engine/.env.example` în `engine/.env` și completează acolo valoarea. Nu include cheia în linia de comandă sau în Git.

```sh
node engine/src/main.ts niche-prepare
node engine/src/main.ts niche500-fetch 530
npm run study:replay
```

1. **Pregătirea** importă sezonul 2026/27 în `engine/date/cote.sqlite` și salvează definiția OddsPapi a pieței 1X2 regulamentare, ID 101 cu selecțiile 101, 102 și 103. Din cele șapte ligi, în intervalul 8–15 decembrie 2026 inclusiv, UTC, fixează 35 de partide în `engine/date/nisa/lot.json` înainte să descarce istoricul fiecăreia.
2. **Extinderea** verifică mai întâi pilotul. La întârzieri de 5, 10 și 20 de secunde se așteaptă 17, 13 și 9 intrări, cu rezultate nete de 4,291, 31,548 și 28,662 unități, cu toleranță de 0,002. Apoi caută meciuri în blocuri de opt zile, de la cele recente spre trecut, excluzând pilotul. Scrie `engine/date/nisa500/catalog.json` și `plan.json`, apoi descarcă primele 530 de partide în ordinea fixată. Primele 500 formează lotul principal. În arhiva studiului au fost necesare 530 pentru analiza secundară cu 500 de partide comparabile live pe ambele burse.
3. **Recalcularea** rulează offline `engine/src/niche500-page.ts`. Deschide `engine/rapoarte/nisa-500.html`. În același director găsești fișierele CSV și JSON. Verifică dacă `all.inventory.total` din `nisa-500.json` este 530 și `main.inventory.total` este 500. Un raport intermediar poate conține mai puține meciuri.

## Limite și reluare

În configurația implicită, colectorul păstrează o rezervă de cinci credite și refuză un abonament cu preț pozitiv. Pe rulare, pregătirea permite cel mult o cerere `markets` și una `fixtures`, iar extinderea permite cel mult 13 cereri `fixtures`. Codul tratează `account` și `historical-odds` ca necontorizate. Verifică termenii aplicabili contului înainte de rulare. Football-Data este limitat local la două încercări în șapte zile.

Istoricul presupune mii de cereri la intervale de minimum 3,1 secunde și poate dura câteva ore. Oprește cu Ctrl+C și repetă comanda întreruptă. Păstrează `engine/date/` pentru reluarea din arhivele deja scrise. Nu rula doi colectori simultan.

Datele pot fi revizuite sau retrase de furnizori. Verificările opresc reproducerea dacă pilotul diferă ori dacă un rezultat final nu se poate identifica univoc după ligă, echipe și ora UTC programată. Simularea folosește orele efective din arhivă și o grilă de 40 de secunde. Cotele istorice nu garantează că un ordin real s-ar fi executat.
