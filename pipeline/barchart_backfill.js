// Barchart-Nachladen 2023–2027 für die Swaplines (einmalig, in der Browser-Konsole auf barchart.com ausführen)
(async () => {
  const CYCLES = {"A6":"HMUZ","B6":"HMUZ","D6":"HMUZ","E6":"HMUZ","J6":"HMUZ","M6":"HMUZ","N6":"HMUZ","S6":"HMUZ","T6":"HMUZ","DX":"HMUZ","ZT":"HMUZ","ZF":"HMUZ","ZN":"HMUZ","TN":"HMUZ","ES":"HMUZ","NQ":"HMUZ","YM":"HMUZ","QR":"HMUZ","EW":"HMUZ","VI":"FGHJKMNQUVXZ","ZC":"HKNZ","ZS":"FHKNX","ZW":"HKNUZ","KE":"HKNUZ","ZL":"FHKNZ","ZM":"FHKNZ","CC":"HKNUZ","CT":"HKNZ","KC":"HKNUZ","SB":"HKNV","OJ":"FHKNUX","LS":"FHKNUX","CL":"FGHJKMNQUVXZ","HO":"FGHJKMNQUVXZ","RB":"FGHJKMNQUVXZ","NG":"FGHJKMNQUVXZ","HE":"GJMNQVZ","LE":"GJMQVZ","GF":"FHJKQVX","GC":"GJMQZ","SI":"HKNUZ","HG":"HKNUZ","PL":"FJNV","PA":"HMUZ"};
  const YEARS = [23, 24, 25, 26, 27], FROM = "2023-01-01";
  const list = Object.entries(CYCLES).flatMap(([s, m]) => YEARS.flatMap(y => [...m].map(l => s + l + y)));
  const out = [], bad = [];
  const url = c => "/proxies/timeseries/queryeod.ashx?symbol=" + c + "&data=daily&maxrecords=640&volume=contract&order=asc&dividends=false&backadjust=false&daystoexpiration=1&contractroll=expiration";
  for (let k = 0; k < list.length; k++) {
    const c = list[k];
    try {
      const r = await fetch(url(c), { credentials: "include" });
      const t = r.ok ? await r.text() : "";
      const rows = t.split("\n").filter(l => l.startsWith(c + ",") && l.split(",")[1] >= FROM);
      rows.length ? out.push(...rows) : bad.push(c + ":" + r.status);
    } catch (e) { bad.push(c + ":" + e.message); }
    if (k % 25 === 0) console.log(k + 1, "/", list.length, c, out.length, "Zeilen,", bad.length, "ohne Daten");
    await new Promise(z => setTimeout(z, 350 + Math.random() * 300));
  }
  const text = out.join("\n") + "\n#ohne-daten " + bad.join(" ") + "\n";
  const gz = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(gz), download: "barchart_2023_2027.csv.gz" });
  document.body.append(a); a.click();
  console.log("FERTIG:", out.length, "Zeilen,", bad.length, "Kontrakte ohne Daten (meist noch nicht gehandelt)");
})();