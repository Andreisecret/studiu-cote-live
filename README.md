# Când o cotă pare prea mică

**Fotbal live · Unibet FR, Polymarket și Kalshi · 500 de meciuri**

Dacă o bursă oferă un preț mult sub probabilitatea sugerată de Unibet, merită să cumperi? Pe 35 de meciuri, rezultatul părea promițător. Pe alte 500, strategia a pierdut bani la toate cele trei întârzieri testate, chiar înainte de comisioane.

[Articol](paper/README.md) · [PDF](paper/studiu.pdf) · [Raport interactiv](results/index.html) · [Reproducere](docs/REPRODUCERE.md)

| Reverificare | Meciuri cu poziții | Intrări | Rezultat net¹ | Randament |
|---|---:|---:|---:|---:|
| 5 s | 251 | 341 | −269,89 | −39,70% |
| 10 s | 210 | 288 | −267,71 | −49,79% |
| 20 s | 161 | 207 | −221,66 | −58,08% |

¹ Unități de plată de 1 USD, cu 10 contracte per intrare. Simulările includ comision, un cent pe contract pentru execuție și o verificare a sumei disponibile la primul nivel al bursei. Fiecare rând este un test separat.

**De ce contează reperul?** La 5 secunde, probabilitatea medie fără marja Unibet era 27,04%. Pe bursă, prețul mediu era 18,13%. Doar 12,02% dintre selecțiile cumpărate au câștigat.

În lotul inițial de 500 de meciuri, 470 au permis comparații live pe ambele burse. Am verificat încă 30 de meciuri pentru a obține 500 cu această acoperire. Randamentele au rămas negative la 5, 10 și 20 de secunde, respectiv −42,33%, −51,31% și −56,97%.

## Explorare fără conturi sau chei

Descarcă proiectul și deschide [results/index.html](results/index.html) într-un browser. Poți schimba numărul de contracte, lichiditatea disponibilă și costul de execuție.

Pentru verificări ai nevoie de Node.js 26 sau mai nou. Codul folosește doar modulele incluse în Node.js.

```sh
npm run verify
npm test
npm run dashboard
```

Prima comandă verifică aritmetica rezultatelor agregate. A doua rulează testele locale cu date sintetice. Ultima reconstruiește pagina interactivă din JSON. Aceste comenzi nu descarcă meciuri și nu cer o cheie API.

## Ce conține proiectul

| Director | Conținut |
|---|---|
| [paper/](paper/) | Articolul în Markdown și PDF |
| [results/](results/) | Raport interactiv, rezultate JSON și tabele CSV |
| [engine/src/](engine/src/) | Colectare, scanner, simulări și verificarea independentă |
| [engine/test/](engine/test/) | Teste pentru prețuri, cronologie, lichiditate și decontare |
| [scripts/](scripts/) | Verificare și regenerare din agregatele publicate |
| [docs/](docs/) | [Reproducerea studiului](docs/REPRODUCERE.md) și [harta proiectului](docs/PROIECT.md) |
| [windows/](windows/) | Comenzi manuale pentru Windows |

## Date și limite

[OddsPapi](https://oddspapi.io/en/docs/get-historical-odds) furnizează istoricul cotelor, iar [Football-Data](https://www.football-data.co.uk/data.php) rezultatele finale. Pentru scannerul separat folosim [The Odds API](https://the-odds-api.com/sports-odds-data/bookmaker-apis.html). Proiectul public include doar rezultate agregate. Reproducerea din datele furnizorilor cere acces propriu și poate dura câteva ore.

Toate tranzacțiile sunt simulate. Nu trimitem ordine la burse. O limită monetară istorică nu garantează că un ordin real s-ar fi executat.