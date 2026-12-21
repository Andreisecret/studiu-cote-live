import type {Role} from './types.ts'

// Separate the French product from other national versions of the same brand.
// The classification describes the feed, not permission to place a bet.
const french = new Set(('circusbet daznbet bwin betclic betsson unibet zeturf feelingbet olybet genybet bet365 yesornojeu netbet netbetsport pmu pokerstars pokerstarsmobile betstars pokerstarssports vbet winamax zebet parionssport parionsweb').split(' '))
const aliases:Record<string,string> = {pmu:'pmu.fr', 'pinnacle+30':'pinnacle', 'pinnacle+0':'pinnacle', 'polymarket.com':'polymarket','kalshi.com':'kalshi', 'betfair_ex_eu':'betfair-ex'}
export function identifyBook(raw:string):{book:string;role:Role;group?:string} {
  const clean=raw.trim().toLowerCase().replace(/^www\./,'')
  const s=Object.hasOwn(aliases,clean)?aliases[clean]:clean
  const name=s.replace(/[\s._-]*(?:\(fr\)|fr|france)$/,'').replace(/[^a-z0-9]/g,'')
  if(/(?:\.fr|_fr|-fr| fr|\(fr\)| france)$/.test(s)&&french.has(name)){
    const book=(name==='netbetsport'?'netbet':name==='yesornojeu'?'yesorno-jeu':['pokerstarsmobile','betstars','pokerstarssports'].includes(name)?'pokerstars':name)+'.fr'
    if(book==='zebet.fr') return {book,role:'other',group:'unibet.fr'}
    return {book,role:'fr'}
  }
  if(s==='polymarket'||s==='kalshi') return {book:s,role:s==='polymarket'?'poly':'kalshi'}
  // Never label an unqualified international feed as a French price.
  if(/^(?:polymarket[._-]us|betfair[-_]ex|exchange|unknown|avg|max)/.test(s)) return {book:s,role:'other'}
  return {book:s,role:s?'ref':'other'}
}
