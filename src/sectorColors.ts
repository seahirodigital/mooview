const palette = ['#78a7df','#e8aa80','#8bbca9','#bc9cd3','#d58d9b','#8cbcc9','#c5bd8e','#a4abd1','#c4a894','#8bb0a5','#c99cbd','#abb8ca','#cea499','#9db9bc','#c4b0d4','#9ea7ad','#d0b695','#a6beb0','#b5a7a4'];
export function sectorColor(symbol: string, symbols: readonly string[]) {
  const index = symbols.indexOf(symbol);
  return palette[Math.max(0, index) % palette.length];
}
