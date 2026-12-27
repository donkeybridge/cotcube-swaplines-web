// Barchart dritter Durchgang: Lücke 08/2021–12/2022 für EW GF KE LE OJ PA PL T6 VI (mit 429-Bremse ab 5 s)
(async () => {
  const CYCLES = {"EW":"HMUZ","GF":"FHJKQVX","KE":"HKNUZ","LE":"GJMQVZ","OJ":"FHKNUX","PA":"HMUZ","PL":"FJNV","T6":"HMUZ","VI":"FGHJKMNQUVXZ"};
  const list = Object.entries(CYCLES).flatMap(([s, m]) => [21, 22, 23].flatMap(y => [...m].map(l => s + l + y)));
  const FROM = "2021-07-01", TO = "2023-01-01", out = [], bad = [];
  const url = c => "/proxies/timeseries/queryeod.ashx?symbol=" + c + "&data=daily&maxrecords=640&volume=contract&order=asc&dividends=false&backadjust=false&daystoexpiration=1&contractroll=expiration";
  const sleep = ms => new Promise(z => setTimeout(z, ms));
  for (let k = 0; k < list.length; k++) {
    const c = list[k];
    let wait = 5000, done = false;
    for (let tries = 0; tries < 8 && !done; tries++) {
      try {
        const r = await fetch(url(c), { credentials: "include" });
        if (r.status === 429) { console.log(c, "429, warte", wait / 1000, "s"); await sleep(wait); wait = Math.min(wait * 2, 120000); continue; }
        const t = r.ok ? await r.text() : "";
        const rows = t.split("\n").filter(l => { const d = l.split(",")[1]; return l.startsWith(c + ",") && d >= FROM && d < TO; });
        rows.length ? out.push(...rows) : bad.push(c + ":" + r.status);
        done = true;
      } catch (e) { bad.push(c + ":" + e.message); done = true; }
    }
    if (!done) bad.push(c + ":429x8");
    if (k % 10 === 0) console.log(k + 1, "/", list.length, c, out.length, "Zeilen,", bad.length, "ohne Daten");
    await sleep(400 + Math.random() * 300);
  }
  const text = out.join("\n") + "\n#ohne-daten " + bad.join(" ") + "\n";
  const gz = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(gz), download: "barchart_2021_2022.csv.gz" });
  document.body.append(a); a.click();
  console.log("FERTIG:", out.length, "Zeilen,", bad.length, "ohne Daten");
})();