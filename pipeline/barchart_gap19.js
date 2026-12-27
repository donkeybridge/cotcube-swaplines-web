// Barchart fünfter Durchgang: die 19 Kontrakte, die beim Reihenbau fehlten (ohne Datumsfilter; vorhandene Zeilen gewinnen beim Import)
(async () => {
  const list = ["M6Z21","N6Z08","N6M09","N6Z21","ZNZ21","ZTZ21","ZFZ21","NQZ21","QRH09","QRZ21","YMZ21","KCZ94","KCZ95","KCK96","KCZ97","KCK98","KCZ98","KCZ99","PLF20"];
  const out = [], bad = [];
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
        const rows = t.split("\n").filter(l => { const d = l.split(",")[1]; return l.startsWith(c + ",") && d; });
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
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(gz), download: "barchart_gap19.csv.gz" });
  document.body.append(a); a.click();
  console.log("FERTIG:", out.length, "Zeilen,", bad.length, "ohne Daten");
})();
