# Cât valorează diferența față de Unibet?

**Fotbal live pe Polymarket și Kalshi** · 500 de meciuri · 17 octombrie – 14 decembrie 2026

[Descarcă studiul în PDF](studiu.pdf) · [Rezultate](../rezultate/) · [Cum poți verifica analiza](../documentatie/REPRODUCERE.md)

La 5 secunde după semnal, cele 341 de poziții ne-ar fi costat 679,89 USD, inclusiv comisioanele și rezerva de execuție. La finalul meciurilor am fi încasat 410 USD. **Pierderea simulată a fost de 269,89 USD**, adică 39,70% din suma investită.

Am simulat cumpărarea unui contract când prețul lui părea mic față de șansa de câștig dedusă din cotele Unibet FR. Judecând după rezultatele meciurilor, chiar și prețul mai mic de pe bursă era prea mare.

La intrare, media probabilităților Unibet era de 27,04%, iar prețul mediu pe bursă implica 18,13%. Au câștigat 41 din 341 de poziții, adică 12,02%.

<!-- grafic:preturi -->

### Ce s-a întâmplat când am schimbat regula

La 10 și la 20 de secunde, pierderea a ajuns la 49,79% și 58,08% din costul intrărilor. Am încercat apoi să intrăm după numai o jumătate de secundă și să vindem la un câștig de 5% sau 10%. Profitul aparent depindea de câteva salturi de preț. Arhiva nu arăta dacă exista un cumpărător la acele prețuri.

Am testat și pariul opus, folosind ordinele și tranzacțiile observate direct pe contractele „Nu” de pe Polymarket. Cu ordine limită lăsate în registru timp de 30 s, am găsit o singură tranzacție care ar fi permis intrarea.

Cu ordine executate direct din ofertele afișate (taker), am putut simula intrări în doar două meciuri. **208 combinații au ieșit pe plus numai dacă am acceptat vânzări întârziate.**

Pentru strategia inițială putem măsura pierderea în simulare. Pentru cea inversă, avem prea puține ocazii cu volum verificabil ca să estimăm un randament credibil.

---

## De la două remize la 500 de meciuri

În pilotul de 35 de partide, intrarea la 10 secunde a produs 13 poziții în opt meciuri. Câștigul simulat a fost de **31,55 USD (+110,88%)**. Două remize au contribuit cu 34,85 USD. Fără acele două meciuri, am fi pierdut 3,30 USD.

Am păstrat regula și am exclus din lotul principal toate partidele pilotului. Am ordonat restul meciurilor eligibile după ora programată, de la cele mai recente, apoi după identificator. Am păstrat primele 500, inclusiv 22 fără prețuri live comparabile. În total, 283 de partide provin din ligi secunde și 217 din primele divizii. Cele două perioade calendaristice se suprapun.

### Meciuri și randamente nete pe competiție

| Competiție | Meciuri | Comparabile | La 5 s | La 10 s | La 20 s |
|---|---:|---:|---:|---:|---:|
| Anglia · Championship | 126 | 118 | −70,01% | −79,44% | −62,53% |
| Spania · Segunda División | 92 | 91 | −19,25% | −28,52% | −83,84% |
| Germania · 2. Bundesliga | 65 | 61 | −27,24% | −38,56% | −32,75% |
| Turcia · Süper Lig | 66 | 65 | −77,46% | −76,16% | −100,00% |
| Scoția · Premiership | 53 | 53 | −46,91% | −28,03% | +37,85% |
| Belgia · Pro League | 49 | 48 | −21,77% | −46,53% | −75,81% |
| Grecia · Super League | 49 | 42 | +13,41% | −32,88% | −30,13% |
| Total | 500 | 478 | −39,70% | −49,79% | −58,08% |

Un meci este comparabil dacă avem în timpul jocului cote Unibet și prețuri pe cel puțin o bursă. Am găsit 472 de astfel de partide pe Polymarket, 476 pe Kalshi și 470 comune. Am asociat scorul final după competiție, ordinea echipelor și ora UTC exactă a startului programat.

### Cele două rezultate pozitive

În Grecia, la 5 secunde, 16 poziții din 15 partide au adus 7,09 USD. În Scoția, la 20 de secunde, 12 poziții din 10 partide au adus 8,24 USD. Dacă eliminăm cel mai bun meci din fiecare grup, rezultatele scad la **−2,17 USD în Grecia și −0,62 USD în Scoția**. Am identificat aceste două grupuri după ce am văzut toate cele 21 de rezultate.

---

## Cumpărarea rezultatului mai ieftin

Am urmărit victoria gazdelor, egalul și victoria oaspeților în timpul regulamentar. Pentru a elimina proporțional marja Unibet, am împărțit inversul fiecărei cote zecimale la suma celor trei inverse. De exemplu, la cote de 2,00, 3,50 și 4,00, victoria gazdelor primește o probabilitate de 48,28%.

De la startul efectiv, am verificat piața la fiecare 40 de secunde. Pentru fiecare meci și bursă am păstrat primul preț cu cel puțin 5 puncte procentuale sub referință, cu minimum 2 puncte rămase după costuri. Am repetat verificarea după 5, 10 sau 20 de secunde.

### Decontare la finalul meciului

| Întârziere | Meciuri | Poziții | Câștigătoare | Brut (USD) | Net (USD) | Randament |
|---|---:|---:|---:|---:|---:|---:|
| 5 s | 251 | 341 | 41 | −208,38 | −269,89 | −39,70% |
| 10 s | 210 | 288 | 27 | −216,69 | −267,71 | −49,79% |
| 20 s | 161 | 207 | 16 | −185,23 | −221,66 | −58,08% |

Am cumpărat câte 10 contracte pentru fiecare poziție. Un contract câștigător plătește 1 USD. Randamentul este rezultatul net împărțit la costul total al intrărilor. Întârzierile pornesc de la aceleași semnale, dar la fiecare reverificare rămân alte poziții. De aceea, diferențele dintre rânduri nu izolează efectul așteptării. Sumele din tabel nu se adună.

<!-- grafic:intervale -->

Am generat câte 5.000 de eșantioane bootstrap pentru fiecare întârziere. Am extras cu înlocuire meciurile cu poziții și am păstrat împreună pozițiile de pe ambele burse. Intervalele descriptive de 95% sunt de la −59,2% la −19,0% pentru 5 s, de la −69,7% la −27,7% pentru 10 s și de la −78,1% la −36,7% pentru 20 s. Ele nu includ incertitudinea privind execuția sau efectul alegerii între strategii.

---

## Cât au contat costurile și volumul

La 5 secunde, din 787 de semnale inițiale, 154 aveau o limită insuficientă sau necunoscută. Am exclus încă 292 la verificarea prețului, a actualizării sau a celor trei selecții. Pentru cele 341 de poziții rămase, pierderea brută de 208,38 USD depășea de peste trei ori costurile de execuție.

| Întârziere | Cost total (USD) | Comisioane | Rezervă | Net Polymarket | Net Kalshi |
|---|---:|---:|---:|---:|---:|
| 5 s | 679,89 | 27,41 | 34,10 | −158,54 | −111,35 |
| 10 s | 537,71 | 22,23 | 28,80 | −155,12 | −112,59 |
| 20 s | 381,66 | 15,74 | 20,70 | −138,69 | −82,98 |

Toate sumele sunt în USD. În costul total intră prețul plătit, comisionul estimat și o rezervă de 0,01 USD pe contract pentru o execuție mai slabă. Pentru N contracte la prețul p am folosit comisionul N × p × (1 − p) × k, cu k de 0,05 pe Polymarket și 0,07 pe Kalshi. Pe Kalshi am folosit multiplicatorul de bază și am rotunjit în sus la cent pe ordin.

Pe Polymarket, cele 175, 155 și 110 poziții au pierdut 45,49%, 54,41% și 73,50% la 5, 10 și 20 s. Pe Kalshi, cele 166, 133 și 97 de poziții au pierdut 33,61%, 44,57% și 43,00%.

### Randamentul după schimbarea condițiilor

| Condiții de intrare | La 5 s | La 10 s | La 20 s |
|---|---:|---:|---:|
| 10 contracte | −39,70% | −49,79% | −58,08% |
| 50 de contracte | −37,45% | −53,12% | −65,99% |
| 100 de contracte | −36,90% | −53,50% | −64,13% |
| 10 contracte, 25% din limita afișată | −39,29% | −52,62% | −66,79% |
| Preț acceptabil timp de 2 s | −29,64% | −47,64% | −58,47% |
| Cel mult o intrare pe meci | −39,99% | −48,73% | −53,41% |
| 500 de meciuri cu ambele burse | −42,33% | −51,31% | −56,97% |

La ambele citiri am cerut o limită monetară suficientă la primul nivel. La a doua, bursa trebuia să fi publicat o actualizare, chiar dacă schimbase doar limita. Am acceptat cote vechi de cel mult 90 s la Unibet și 30 s pe bursă, cu un decalaj de cel mult 40 s între surse.

Ultimul rând folosește o extindere la 530 de partide, dintre care 500 aveau date pe ambele burse. Cu 470 de meciuri comune, această verificare depinde în mare parte de același lot.

---

## Intrarea după o jumătate de secundă

Am înlocuit scanarea la 40 de secunde cu o verificare la fiecare actualizare. Din 897 de semnale, 600 au trecut filtrele de preț, disponibilitate și limită. Pentru **217 poziții din 178 de meciuri**, bursa a publicat încă o actualizare a selecției în cele 500 ms. Aceste poziții ar fi costat 597,09 USD. Păstrate până la final, ar fi pierdut 107,09 USD (−17,94%).

### Cât am fi putut încasa la vânzare

| Regula de ieșire | Ținta +5% | Ținta +10% |
|---|---:|---:|
| Atingeri în primele 0,5 secunde | 7 | 3 |
| Atingeri în primele 5 secunde | 19 | 12 |
| Atingeri în primele 20 de secunde | 41 | 29 |
| Atingeri în primul minut | 64 | 48 |
| Atingeri până la final | 176 | 166 |
| Timp median până la atingere | 122,34 s | 171,87 s |
| Net la primul preț indicativ peste țintă | +66,37 USD | +64,66 USD |
| Net dacă încasăm exact profitul vizat | −61,94 USD | −67,86 USD |
| Net la primul preț care trece filtrul 1X2 | −93,07 USD | −76,00 USD |

Intervalele se măsoară de la intrare și se suprapun. Mediana include doar pozițiile care au atins ținta. Dacă prețul nu a atins ținta, am păstrat contractul până la decontare.

La +5%, cele 176 de poziții închise exact la țintă ar fi adus 25,48 USD. Celelalte 41 ar fi pierdut 87,42 USD la decontare. La +10%, câștigul de 48,11 USD ar fi acoperit mai puțin de jumătate din pierderea de 115,97 USD a celorlalte 51 de poziții. Am inclus comisionul și rezerva pe ambele sensuri când am simulat o vânzare.

Într-un meci, prețul de 7 cenți la intrare a urcat la 94 și a coborât la 12 după doar 50 ms. La vârf, cele trei probabilități însumau 197%. În cele 8,45 milioane de actualizări live, istoricul inițial nu arată ce volum puteam vinde la un asemenea preț.

### Când am acceptat prețul de ieșire

După inspecția datelor, am cerut trei prețuri active, vechi de cel mult 5 s, cu limite pentru 10 contracte și probabilități însumate între 99% și 105%. Au rămas 112 atingeri la +5% și 103 la +10%. Chiar și așa, limita de cumpărare nu spune cât am fi putut vinde.

---

## Cât costă o cumpărare urmată de vânzare

Dacă am fi putut revinde fiecare poziție exact la prețul de intrare, comisioanele și rezerva de execuție ar fi consumat cel puțin 5% din costul fiecăreia dintre cele 217 poziții. Pentru 189 dintre ele, pierderea ar fi fost de cel puțin 10%. Pierderea mediană a fost de **18,18%**, chiar înainte de a lua în calcul diferența dintre prețul cerut și cel oferit.

### Ce a rămas din cele 100 de reguli de ieșire

Am combinat două ținte cu cinci opțiuni de stop și zece durate de deținere, detaliate în secțiunea următoare. Șapte reguli au ieșit pe plus la prețurile indicative. După aplicarea filtrului 1X2, toate cele 100 au pierdut bani.

Dintre cele 80 cu stop activ, regula cu pierderea procentuală cea mai mică pe primele 344 de meciuri urmărea un profit de 10%, cu stop la 20% și fără termen. Am verificat-o pe cele 156 de meciuri rămase.

| Perioada | Poziții | La țintă | La stop | Net (USD) | Randament |
|---|---:|---:|---:|---:|---:|
| Primele 344 de meciuri | 133 | 23 | 109 | −62,64 | −17,21% |
| Ultimele 156 de meciuri | 84 | 10 | 74 | −54,71 | −23,47% |
| Total | 217 | 33 | 183 | −117,36 | −19,65% |

O poziție din prima perioadă a ajuns la decontare. Totalurile folosesc valorile nerotunjite.

### Dacă așteptăm un preț mai bun la cumpărare

Am plasat în simulare ordine limită valabile 30 s, cu un cent sub prețul indicativ și cu limita între 0,40 și 0,80 USD. Niciuna dintre cele 300 de combinații maker nu a ieșit pe plus. Tabelul păstrează ținta de 10%, stopul de 20% și durata de 10 s care au dat cel mai bun randament la pragul de 10 puncte procentuale.

| Prag minim | Ordine | Intrări | Meciuri | Peste 10 s | Net (USD) | Randament |
|---|---:|---:|---:|---:|---:|---:|
| 10 puncte | 78 | 64 | 52 | 48 | −92,20 | −27,29% |
| 15 puncte | 57 | 48 | 38 | 35 | −94,66 | −39,99% |
| 20 de puncte | 31 | 27 | 21 | 21 | −66,29 | −51,19% |

Am dedus execuțiile din schimbările prețului indicativ și din limite. La pragul de 10 puncte, 36 dintre cele 64 de poziții ar fi depășit termenul cu peste 5 s.

---

## Ce se putea cumpăra pe „Nu”

Dacă Unibet dădea gazdelor o șansă mai mare decât indica Polymarket, am încercat și poziția opusă. Un contract „Nu” pe victoria gazdelor plătește la egal sau la victoria oaspeților. Pentru preț și volum am folosit exclusiv mesajele contractului „Nu” de pe aceeași piață. Am exclus din calcul orice preț dedus din „Da”.

Am identificat 1.500 de contracte „Nu”, câte trei pe meci. Arhiva conține 78.848 de mesaje de tranzacționare pe 1.498 dintre ele și 12.394 de instantanee ale registrului de ordine în 490 de meciuri. Pe Kalshi am găsit 102 prețuri afișate pentru 34 de meciuri, fără oră exactă și volum. **Testul invers acoperă doar Polymarket.**

### De la semnal la ordin

| Decizie după | Reconfirmări | Unibet actualizat | Ordine maker | Intrări maker | Intrări taker |
|---|---:|---:|---:|---:|---:|
| 0,5 s | 73 | 0 | 30 | 1 | 0 |
| 1 s | 85 | 2 | 29 | 1 | 2 |
| 2 s | 90 | 2 | 29 | 0 | 1 |
| 5 s | 63 | 0 | 11 | 0 | 1 |
| 10 s | 37 | 9 | 12 | 0 | 0 |

Am urmărit prima diferență de cel puțin 10, 15 sau 20 de puncte procentuale pentru fiecare prag și meci. Cele 316 semnale inițiale provin din 143 de partide. La fiecare întârziere am cerut o nouă publicare pe Polymarket și am refăcut comparația. Coloana Unibet numără cazurile în care și casa a republicat toate cele trei cote după semnal. Rândurile se suprapun. În total, reconfirmările acoperă 83 de meciuri.

### Cele 1.500 de reguli pentru fiecare tip de ordin

Am combinat cele cinci întârzieri și trei praguri cu ținte nete de 5% sau 10%, stopuri de 5%, 10%, 15%, 20% sau fără stop și zece durate maxime de deținere. Am folosit 5, 10, 20, 30, 60, 120, 300, 600 și 900 s, plus varianta fără termen.

Pentru comparația principală am păstrat filtrul de 0,40–0,80 USD pe selecția și ordinul de referință „Da”. Într-o a doua grilă am cerut ca și prețul de cumpărare pe „Nu” să fie în interval.

---

## Maker. O singură vânzare eligibilă

Un ordin maker așteaptă în registru la un preț ales dinainte. Am simulat cumpărarea a 10 contracte cu un cent sub cea mai bună ofertă de cumpărare. Am cerut o cotație directă veche de cel mult 5 s, fără o tranzacție ulterioară care să o contrazică. Ordinul rămâne activ 30 s.

Am considerat intrarea posibilă dacă în acest timp s-au vândut cel puțin 10 contracte într-o tranzacție cu cel puțin un cent sub limita noastră. La ieșire am cerut o cumpărare de minimum 10 contracte la cel puțin un cent peste ținta rotunjită în sus la cent. Am calculat încasarea la limita proprie, cu comision maker zero și fără recompense. Chiar dacă prețul a trecut de limită, poziția ordinului nostru în coadă rămâne necunoscută.

### Holstein Kiel – Arminia Bielefeld

În tot lotul, o singură vânzare a îndeplinit condițiile. Am surprins-o atât la plasarea după 0,5 s, cât și după 1 s. Limita simulată de 0,32 USD pentru „Nu” pe victoria oaspeților ar fi costat 3,20 USD. La decontare s-ar fi pierdut întreaga sumă.

| Rezultat în grila principală | Reguli |
|---|---:|
| Fără intrare | 1.300 |
| Cu intrare și cel puțin o ieșire ratată la termen | 184 |
| Cu intrare și decontare fără termen ratat | 16 |
| Cu toate pozițiile vândute la timp | 0 |

Toate cele 200 de reguli cu intrare au pierdut bani. Dacă impunem intervalul de 0,40–0,80 USD și contractului „Nu”, dispare singura intrare.

### Rangers – Falkirk, cu ordin valabil două minute

La 10 s după semnal, probabilitatea egalului era de 82,15% la Unibet și 48,01% pe Polymarket. Diferența de 34,14 puncte depășea pragul de 15. Cea mai veche cotă Unibet avea deja 23 s.

Cu valabilitatea extinsă la 120 s, o vânzare după 103,958 s ar fi permis intrarea la limita de 0,51 USD pe „Nu” la egal. O cumpărare după încă 67,081 s ar fi permis ieșirea la 0,54 sau 0,57 USD. Pentru 10 contracte, profitul ar fi fost de **0,30 sau 0,60 USD**. Dacă folosim doar un sfert din volumul observat, ordinul nu se mai execută.

Dacă admitem ca dovadă și volumul din registru, la ținta de 10% fără stop sau termen se adaugă un al doilea meci, cel al echipei La Louvière. Pierderea de 4,80 USD la decontare duce rezultatul celor două partide la **−4,20 USD**.

---

## Taker. Cât de repede puteam vinde?

Un ordin taker cumpără din ofertele deja afișate. Am cerut un registru primit până la decizie, vechi de cel mult 5 s și fără alte mesaje între timp. Am parcurs ofertele de vânzare de la cel mai mic preț la intrare și ofertele de cumpărare de la cel mai mare preț la ieșire. Am cerut volum pentru toate cele 10 contracte.

Diferența dintre prețul de cumpărare și cel de vânzare intră direct în calcul. Am adăugat comisionul Polymarket pe fiecare nivel și 0,01 USD pe contract la fiecare operațiune. La țintă, stop sau termen am simulat o reacție de 500 ms. Am acceptat primul registru cu volum suficient în următoarea secundă. Aceeași regulă se aplică ieșirilor maker la stop sau termen.

### De ce am exclus cele 208 rezultate pozitive

| Rezultat în grila principală | Reguli |
|---|---:|
| Fără intrare | 1.200 |
| Cu intrare și cel puțin o ieșire tardivă | 300 |
| Dintre acestea, pe plus dacă acceptăm întârzierea | 208 |
| Cu toate pozițiile vândute la timp | 0 |

Un ordin pentru care nu găsim un cumpărător la timp rămâne în bilanțul care admite întârzieri. Îi atribuim prețul de la prima ieșire ulterioară posibilă sau valoarea de la decontare. În coloana cu ieșiri la timp, rezultatul rămâne necompletat.

La **PAOK – Iraklis**, am găsit 25 de contracte la 0,39 USD. Același registru apare la deciziile după 1, 2 și 5 s. Următoarea ofertă suficientă de cumpărare apare în arhivă după mai bine de 26 de minute. Cel mai lung termen testat era de 15 minute.

La **Holstein Kiel – Dynamo Dresden**, după 1 s erau 26,31 contracte la 0,62 USD. Am fi plătit 6,4178 USD pentru zece, cu costuri. Pentru un termen de 120 s, următoarea vânzare pe care o putem calcula apare după 288,534 s, la 0,31 USD. Pierderea de 3,52475 USD descrie acea ieșire târzie. Fără stop și fără termen, pierderea la decontare ar fi fost de 6,4178 USD la ținta de 5%.

### Dacă și contractul „Nu” trebuie să coste 0,40–0,80 USD

Rămâne doar al doilea meci. Cele 100 de reguli cu intrare au rezultat negativ. În 98 de cazuri nu putem confirma ieșirea la timp, iar celelalte două ajung la decontare. O pauză între două registre poate ascunde atât o vânzare posibilă, cât și dispariția ofertelor.

---

## Ce putem susține după aceste teste

Pe cele 500 de partide, cumpărarea rezultatului mai ieftin și păstrarea lui până la final ar fi pierdut bani chiar și fără comisioane. La 5 s, doar 12 dintre cele 341 de poziții aveau toate cotele Unibet republicate după semnal. Este posibil ca bursa să fi reacționat prima la o fază din joc. Fără un jurnal sincronizat al evenimentelor de pe teren, cauza rămâne necunoscută.

La strategia inversă, datele susțin câteva calcule punctuale. Pentru un randament al strategiei ar trebui să știm mai des ce volum a rămas disponibil după semnal și după decizia de ieșire.

### Două verificări ale execuției

La **Cádiz – Ceuta**, am permis o așteptare de până la 30 s pentru un registru nou și am reverificat semnalul înainte de cumpărare. Prețul a coborât de la 0,70 la 0,66 USD în 5,614 s. La 10 contracte, am fi pierdut 0,40 USD din preț, 0,2172 USD din comisioane și 0,20 USD din rezerva de execuție. Pierderea totală ar fi fost de 0,8172 USD.

La **Dynamo Dresden – St. Pauli**, am acceptat și un registru urmat de o tranzacție între prețul cerut și cel oferit. O cumpărare la 0,55 USD și o ieșire la 0,63 USD chiar la atingerea țintei ar fi adus 0,3597 USD net. După o reacție de 500 ms, arhiva nu mai confirmă vânzarea în timpul permis.

### Cât depinde rezultatul de un singur meci

Am comparat primele 344 de meciuri cu ultimele 156, de la 28 noiembrie UTC. Ambele perioade fuseseră deja analizate. Dintre variantele inverse cu toate pozițiile vândute la timp, niciuna nu a făcut profit în ambele perioade. Niciuna nu a rămas pe plus după eliminarea celui mai bun meci.

O verificare independentă ar cere alte meciuri, cu regulile fixate înainte de colectare și cu un istoric continuu al prețurilor și volumelor pe ambele părți ale registrului.

### Surse și date pentru verificare

Am folosit [OddsPapi](https://oddspapi.io/en/docs/get-historical-odds) pentru cotele istorice și [Football-Data](https://www.football-data.co.uk/data.php) pentru scoruri. Am verificat piețele cu [PMData](https://pmdata.dev/docs/schemas/polymarket/markets-catalog) și [KacData](https://kacdata.com/docs/schemas/markets-catalog). Mesajele „Nu” provin din [PendulumFlow v3.1](https://huggingface.co/datasets/chitoyuuri/polymarket-l2-v3-1-archive), filtrate și agregate local, cu ore în UTC, sub [CC BY-NC 4.0](https://creativecommons.org/licenses/by-nc/4.0/).

Ipotezele urmează documentația despre [comisioanele Polymarket](https://docs.polymarket.com/trading/fees), [execuția ordinelor](https://docs.polymarket.com/trading/place-orders) și [tarifele Kalshi](https://kalshi.com/docs/kalshi-fee-schedule.pdf). Am presupus decontare normală, fără anulări. Am exclus schimbul valutar, transferurile și impozitele. Nu am trimis ordine reale.

[Rezultatele inițiale](../rezultate/nisa-500.json) · [Ieșiri și stopuri](../rezultate/direct/) · [Ordine pe „Nu”](../rezultate/invers/) · [Metoda de verificare](../documentatie/REPRODUCERE.md)
