import {mkdirSync,mkdtempDisposableSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'
import {page500} from '../motor/src/niche500-page.ts'
import {withInverse} from './dashboard-invers.ts'

const results=fileURLToPath(new URL('../rezultate/',import.meta.url))
const data=JSON.parse(readFileSync(join(results,'nisa-500.json'),'utf8'))
const work=mkdtempDisposableSync(join(tmpdir(),'odds-report-'))
try {
  const local=join(work.path,'rapoarte')
  mkdirSync(local)
  page500(work.path,data)
  const html=readFileSync(join(local,'nisa-500.html'),'utf8')
    .replace(/<a download href="nisa-500-(meciuri|executii)\.csv">[^<]*<\/a>/g,'')
    .replace('href="nisa-500.md">Rezumat','href="../articol/studiu.pdf">Studiul complet (PDF)')
    .replace('Fotbal live în șapte campionate. Verificăm aceleași semnale la 5, 10 și 20 de secunde, separat de cele 35 de partide pe care am ales regula.', 'La 5, 10 și 20 de secunde după semnal, strategia a pierdut între 39,70% și 58,08% din suma investită. Pentru strategia inversă pe Polymarket, am găsit prea puține intrări ca să estimăm un randament credibil.')
    .replace('Cât rămâne din fiecare intrare','Cumpărare și decontare la finalul meciului')
    .replace('Simulăm achiziția a 10 contracte, cu decontare la finalul meciului.', 'Am urmărit șapte campionate și am exclus cele 35 de meciuri folosite la alegerea regulii. Am simulat cumpărarea a 10 contracte pe poziție.')
    .replace('După extindere avem 530 meciuri noi.', 'Lotul extins cuprinde 530 de meciuri, inclusiv cele 500 inițiale.')
    .replace('Lista și jurnalul conțin și eventualele partide suplimentare, marcate separat.', 'Publicăm doar rezultatele agregate. Jurnalul pe meci se generează local, din datele furnizorilor.')
  if(/href="nisa-500-(meciuri|executii)/.test(html))throw Error('Există o trimitere la date locale.')
  writeFileSync(join(results,'index.html'),withInverse(html))
  console.log('Raport offline generat în rezultate/index.html')
} finally {
  work.remove()
}
