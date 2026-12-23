# Strategia directă

Am simulat cumpărarea a 10 contracte când prețul pe bursă era sub probabilitatea calculată din cotele Unibet FR după eliminarea marjei. Istoricul conține prețuri indicative și limite de cumpărare. La vânzare, prețul oferit de cumpărători și volumul disponibil rămân necunoscute.

La [500 ms după semnal](iesire-500ms.csv) am putut simula 217 intrări în 178 de meciuri. Dacă vindem la primul preț care oferă un câștig de cel puțin 5%, obținem +66,37 USD. Dacă încasăm exact 5% la aceleași 176 de atingeri, rezultatul scade la −61,94 USD. În ambele cazuri, celelalte 41 de poziții pierd 87,42 USD la decontare.

Din cele [100 de reguli cu și fără stop](stop-500ms.csv), șapte au rezultat pozitiv la prețul indicativ. După filtrarea cotațiilor 1X2, toate 100 pierd bani. Dintre cele 80 cu stop activ, cea mai bună regulă pe primul lot pierde 23,47% pe ultimul lot.

Pentru [ordinele maker](maker.csv) am folosit limite între 0,40 și 0,80 USD, valabile 30 s, cu comision maker zero. La diferențe minime de 10, 15 și 20 de puncte procentuale, simularea estimează 64, 48 și 27 de intrări. Toate cele 300 de reguli pierd bani pe lotul complet.

## Cum se citesc coloanele

În primul tabel, `prima_actualizare` verifică numai prima cotație după intrare. `indicativ` acordă tot câștigul la prima depășire a țintei, iar `plafonat` acordă exact ținta. `filtrat` cere trei cotații active, vechi de cel mult 5 s, cu limite suficiente și probabilități însumate între 99% și 105%. Ferestrele de timp sunt cumulative. Mediana până la țintă include doar pozițiile care o ating.

În celelalte tabele, `selectie` cuprinde primele 344 de meciuri, `verificare` ultimele 156, iar `total` toate cele 500. Aceeași poziție apare în mai multe scenarii, deci rezultatele lor nu se adună.

`roi_pct` reprezintă rezultatul net împărțit la costul intrărilor, în procente. Zero la stop sau la durata maximă dezactivează limita respectivă. Rezultatul include ieșirile după termen și decontările. Coloana `intarzieri_peste_5s` numără cazurile în care durata a depășit termenul cu peste 5 secunde.

## Verificare

Din rădăcina depozitului, `node scripturi/verifica-direct.mjs` verifică tabelele publice fără acces la internet. Pentru a le regenera din cele trei rapoarte JSON locale cu același nume, rulează `node scripturi/export-direct.mjs ..` dacă folderul `rapoarte` se află lângă depozit.
