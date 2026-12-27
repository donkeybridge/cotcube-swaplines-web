// Barchart vierter Durchgang: Lücken 2020/21 bei EW, S6, T6 und TN (mit 429-Bremse ab 5 s)
(async () => {
  const list = ["EW", "S6", "T6"].flatMap(s => [20, 21].flatMap(y => [..."HMUZ"].map(l => s + l + y))).concat(["TNH21", "TNM21", "TNU21", "TNZ21", "TNH22"]);
  const FROM = "2020-01-01", TO = "2021-11-01", out = [], bad = [];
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
    console.log(k + 1, "/", list.length, c, out.length, "Zeilen,", bad.length, "ohne Daten");
    await sleep(400 + Math.random() * 300);
  }
  const text = out.join("\n") + "\n#ohne-daten " + bad.join(" ") + "\n";
  const gz = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(gz), download: "barchart_2020.csv.gz" });
  document.body.append(a); a.click();
  console.log("FERTIG:", out.length, "Zeilen,", bad.length, "ohne Daten");
})();
