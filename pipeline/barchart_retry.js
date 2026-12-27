// Barchart zweiter Durchgang: nur die mit 429 abgelehnten Kontrakte, bei 429 warten (5 s, verdoppelnd bis 120 s) und erneut versuchen
(async () => {
  const list = "E6H23,E6M23,E6U23,E6Z23,E6H24,E6M24,E6U24,E6Z24,E6H25,E6M25,E6U25,E6Z25,E6H26,N6M26,N6U26,N6Z26,N6H27,N6M27,N6U27,N6Z27,S6H23,S6M23,S6U23,S6Z23,S6H24,S6M24,S6U24,S6Z24,S6H25,S6M25,S6U25,S6Z25,S6H26,ZTM26,ZTU26,ZTZ26,ZTH27,TNM27,KEU23,GFJ24,SIH25".split(",");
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
        const rows = t.split("\n").filter(l => l.startsWith(c + ",") && l.split(",")[1] >= "2023-01-01");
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
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(gz), download: "barchart_retry.csv.gz" });
  document.body.append(a); a.click();
  console.log("FERTIG:", out.length, "Zeilen,", bad.length, "ohne Daten");
})();
