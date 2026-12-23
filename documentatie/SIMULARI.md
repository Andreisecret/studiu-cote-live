# Simulări după semnal

Din rădăcina proiectului, `npm test` verifică inclusiv 31 de scenarii sintetice pentru intrări, ieșiri, comisioane și lichiditate. Cu `node scripturi/verifica-invers.mjs` poți verifica [tabelele publicate](../rezultate/invers/README.md). Ambele comenzi funcționează offline, fără arhive.

## Strategia directă

Pregătește cele 530 de partide și rezultatele finale conform [ghidului de reproducere](REPRODUCERE.md). Păstrează ordinea din `motor/date/nisa500/plan.json` și `catalog.json`. Primele 500 de partide formează lotul principal.

```sh
cd motor
node src/iesire-500ms.ts
node src/stop-500ms.ts
node src/maker.ts
```

În `rapoarte/` găsești rezultatele pentru țintele de 5% și 10%, grila cu stop și durată maximă, apoi simularea ordinelor limită. Prețurile istorice sugerează când s-ar fi putut executa un ordin. Nu cunoaștem poziția lui în coadă.

## Strategia inversă pe Polymarket

Rămâi în `motor/`. Ai nevoie de `rapoarte/maker-semnale.json`, generat de ultima comandă sau separat cu `node src/maker-semnale.ts`. Codul verifică cele 316 semnale Polymarket din lotul principal la cinci întârzieri. Dacă arhiva diferă, verificările pot opri simularea.

Pregătește local extrasele pentru contractele **NU** în `date/contracte-nu/`. Proiectul nu include arhivele sau descărcarea și conversia lor. Studiul a folosit date din [PendulumFlow v3.1](https://huggingface.co/datasets/chitoyuuri/polymarket-l2-v3-1-archive).

| Fișier sau director | Conținut necesar |
|---|---|
| `matches.json` | Listă cu `idx` de la 1 la 500, `id`, `market_slug`, `side` (H, D sau A), `outcome` (No), `kick` și `end_ms` în milisecunde UTC. |
| `tokens.csv` | `idx,market_slug,asset_id,condition_id,side,outcome,kick,end_ms`. Păstrează `asset_id` ca text zecimal și `condition_id` în hexazecimal cu prefixul `0x`. |
| `observatii/`, `signals/`, `record/`, `bbo/` | Fișiere Parquet cu evenimentele tokenului NU, grupate pe ore UTC. Numele încep cu `YYYY-MM-DDTHH`. |

Pentru fiecare eveniment, păstrează `idx, market_slug, market_side, asset_id, market_hex, at_ms, received_ms, event_type, best_bid, best_ask, bids, asks, price, size, side, transaction_hash, mirror_dropped, row_ordinal, source`. Câmpul `received_ms` include întârzierea de recepție. Ultimul nivel din fiecare listă de perechi `price, size` reprezintă cel mai bun preț. Perechea `source, row_ordinal` identifică unic rândul.

Rulează `node src/nu-intarzieri.ts`. Acesta scrie cele 1.580 de evaluări în `delays.json` și orele suplimentare în `ore-bbo.json`. Pentru fiecare oră cerută, pune în `bbo/` fișierul `<ora>.parquet` sau un manifest `<ora>.parts` cu lista JSON a sufixelor și fragmentele corespunzătoare `.parquet` ori `.empty`.

Instalează DuckDB CLI în `PATH` sau setează variabila `DUCKDB` la calea executabilului. Rulează în ordine cele trei programe.

```sh
node src/nu-replay.ts
node src/nu-taker-recheck.ts
node src/nu-taker.ts
```

Primul program verifică tokenul și orele, apoi simulează ordinele maker. Al doilea verifică din nou semnalul la primirea unui carnet de ordine. Ultimul simulează cumpărarea și vânzarea taker pe nivelurile disponibile. Rezultatele locale apar în `rapoarte/nu-invers/` și `rapoarte/nu-taker/`. Unde lipsesc observații NU, codul nu deduce prețul din contractul DA.

## Exportul agregatelor

Comenzile următoare rescriu fișierele CSV din `rezultate/direct/` și `rezultate/invers/` și verifică rezultatele față de lotul publicat.

```sh
cd ..
node scripturi/export-direct.mjs motor
node scripturi/export-invers.mjs motor
npm run verify
```
