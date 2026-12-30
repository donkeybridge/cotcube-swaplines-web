import json, sys
d = json.load(open(sys.argv[1])); R, Z = d['real'], d['rnd']
q = lambda a, p: sorted(a)[min(len(a) - 1, int(p * len(a)))]
print(d['from'], d['to'], 'geprüft ab', d['split'], '| Tests', R['tests'], '| Zufallsläufe', len(Z))
for i, c in enumerate(d['cut']):
    for k, n in (('hit', 'Treffer in der Suche'), ('same', 'danach gleiche Richtung'), ('conf', 'danach |t|>=2')):
        z = [x[k][i] for x in Z]; print(f'|t|>={c} {n:26} echt {R[k][i]:5}  Zufall Mitte {q(z,.5):5} 95% {q(z,.95):5}  Anteil Zufall>=echt {sum(x >= R[k][i] for x in z)/len(z):.3f}')
b = [x['best'] for x in Z]; print(f"stärkster t-Wert echt {R['best']:.2f}, Zufall Mitte {q(b,.5):.2f}, 95% {q(b,.95):.2f}")
f = lambda x: f"{x['a']:18}{'▲' if x['g']>0 else '▼'}{x['th']} -> {x['b']:18}{x['w']:10} bis2018 n{x['s']['n']:4} {x['s']['m']:+.2f} t{x['s']['t']:+.1f} | ab2019 " + (f"n{x['c']['n']:4} {x['c']['m']:+.2f} t{x['c']['t']:+.1f}" if x['c'] else '-')
L = R['list']; print('\n# stärkste der Suche'); [print(f(x), '' if x['cross'] else '(gleiche Gruppe)') for x in sorted(L, key=lambda x: -abs(x['s']['t']))[:15]]
C = [x for x in L if x['c'] and x['c']['t'] * x['s']['t'] > 0 and abs(x['c']['t']) >= 2]
print('\n# bestätigt', len(C)); [print(f(x), '' if x['cross'] else '(gleiche Gruppe)') for x in sorted(C, key=lambda x: -min(abs(x['s']['t']), abs(x['c']['t'])))[:30]]
