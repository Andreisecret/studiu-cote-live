# Polymarket · contractele „Nu”

În 500 de partide, 316 semnale au venit din 143 de meciuri. Cu ordine maker valabile 30 s, două întârzieri au surprins aceeași vânzare. Cu ordine taker, patru intrări simulate au folosit două registre distincte. Toate cele 208 combinații taker care păreau profitabile în testul principal depind de o ieșire tardivă.

## Cum se citesc tabelele

[Acoperirea](acoperire.csv) arată câte semnale au rămas după reverificarea diferenței față de Unibet FR la fiecare întârziere. În [maker.csv](maker.csv) și [taker.csv](taker.csv) fiecare rând testează o combinație pentru 10 contracte. Cele două filtre au câte 1.500 de combinații fiecare.

- `initial` păstrează intervalul 0,40–0,80 USD aplicat selecției de referință „Da”. `initial_si_nu` îl cere și pentru limita maker sau prețul mediu de cumpărare taker al contractului „Nu”.
- `intarziere_ms` măsoară timpul de la semnal până la decizie. `prag_pp` este diferența minimă în puncte procentuale. Ținta și stopul sunt procente. Zero la stop dezactivează stopul. Zero la durata maximă permite deținerea până la decontare.
- `net_usd` include rezultatul ulterior dacă termenul a fost ratat. `net_la_timp_usd` rămâne gol dacă o ieșire a întârziat. `net_vanzari_la_timp_usd` cere ca toate pozițiile să fi fost vândute în timp util, fără decontări. Fără intrări, rezultatul rămâne gol.
- Selecția cuprinde primele 344 de meciuri în ordine cronologică, verificarea pe ultimele 156. Coloanele pe perioade și rezultatul fără cel mai bun meci pornesc de la `net_usd`.

În [testele de sensibilitate](sensibilitate.csv), `intrari` numără aparițiile aceleiași oportunități la praguri și întârzieri diferite. `observatii_distincte` le grupează după mesajul de piață. Coloanele începând cu `combinatii_cu_intrari` numără reguli. Ultimele două cer vânzarea tuturor pozițiilor la timp. Lotul `fix` păstrează cele 73 de semnale confirmate la 0,5 s. Nu aduna rezultatele între praguri, filtre sau variante.

## Două comparații

[Exemplele](exemple.csv) arată efectul câtorva ipoteze de execuție.

- **Maker.** Cu ordin valabil 120 s (`wait120`), la 10 s după semnal, prag de 15 pp și țintă de 10%, simularea a câștigat 0,60 USD într-un singur meci. La 25% din volum (`quarter120`), intrarea dispare. Dacă acceptăm și cantitățile din registru (`both120`), al doilea meci aduce o pierdere de 4,80 USD la decontare.
- **Taker.** Pentru aceeași decizie la 10 s după un semnal de 10 pp, varianta optimistă `broadFast` vinde imediat și câștigă 0,3597 USD. Cu o reacție de 500 ms (`broad`), următorul registru suficient apare după termen. Profitul de 2,4057 USD din acea coloană nu confirmă o ieșire în cele 20 s cerute.

## Verificare

Din rădăcina proiectului, `node scripturi/verifica-invers.mjs` verifică offline tabelele și relațiile dintre ele. Pentru refacerea exportului, `node scripturi/export-invers.mjs ..` citește două rezultate locale din `date/contracte-nu/` (`rezultate-replay.json` și `rezultate-taker.json`) și le compară cu `principal.csv` și `grila.csv` din `rapoarte/nu-invers/` și `rapoarte/nu-taker/`. Argumentul `..` indică directorul local al studiului. Exportul pornește de la simulările deja calculate. Datele brute și configurațiile private rămân locale.

[Studiul complet](../../articol/studiu.pdf) descrie metodologia și limitele datelor.
