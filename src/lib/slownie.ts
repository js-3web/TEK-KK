// Kwota słownie, potrzebna w umowach.
const J = ['', 'jeden', 'dwa', 'trzy', 'cztery', 'pięć', 'sześć', 'siedem', 'osiem', 'dziewięć', 'dziesięć', 'jedenaście', 'dwanaście', 'trzynaście', 'czternaście', 'piętnaście', 'szesnaście', 'siedemnaście', 'osiemnaście', 'dziewiętnaście']
const D = ['', '', 'dwadzieścia', 'trzydzieści', 'czterdzieści', 'pięćdziesiąt', 'sześćdziesiąt', 'siedemdziesiąt', 'osiemdziesiąt', 'dziewięćdziesiąt']
const S = ['', 'sto', 'dwieście', 'trzysta', 'czterysta', 'pięćset', 'sześćset', 'siedemset', 'osiemset', 'dziewięćset']
const G = [['', '', ''], ['tysiąc', 'tysiące', 'tysięcy'], ['milion', 'miliony', 'milionów'], ['miliard', 'miliardy', 'miliardów']]
const form = (n: number, f: string[]) => (n === 1 ? f[0] : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? f[1] : f[2])
const upTo999 = (n: number) => [S[Math.floor(n / 100)], n % 100 < 20 ? J[n % 100] : `${D[Math.floor((n % 100) / 10)]} ${J[n % 10]}`].join(' ').trim()
export function slownie(kwota: number): string {
  const gr = Math.round(Math.abs(kwota) * 100), zl = Math.floor(gr / 100)
  const parts: string[] = []
  let n = zl, i = 0
  while (n > 0) {
    const t = n % 1000
    if (t) parts.unshift(i && t === 1 ? G[i][0] : `${upTo999(t)} ${i ? form(t, G[i]) : ''}`.trim())
    n = Math.floor(n / 1000); i++
  }
  return `${kwota < 0 ? 'minus ' : ''}${parts.join(' ').replace(/ +/g, ' ') || 'zero'} ${form(zl, ['złoty', 'złote', 'złotych'])} ${String(gr % 100).padStart(2, '0')}/100`
}
