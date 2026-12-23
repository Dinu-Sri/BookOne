// The island, drawn from the longitude and latitude of towns and headlands along its coast. A picture, not a survey.
const coast = [[80.23,9.83],[80.40,9.66],[80.58,9.47],[80.81,9.27],[80.97,9.00],[81.11,8.82],[81.20,8.69],[81.25,8.57],[81.19,8.50],[81.31,8.49],[81.38,8.34],[81.44,8.13],[81.57,7.92],[81.70,7.74],[81.83,7.41],[81.88,7.20],[81.86,6.88],[81.78,6.66],[81.66,6.47],[81.50,6.35],[81.34,6.21],[81.12,6.12],[80.80,6.02],[80.59,5.92],[80.43,5.96],[80.22,6.02],[80.08,6.18],[80.00,6.42],[79.94,6.60],[79.87,6.80],[79.84,6.95],[79.83,7.21],[79.79,7.58],[79.74,7.90],[79.72,8.12],[79.77,8.28],[79.82,8.08],[79.87,8.25],[79.86,8.52],[79.94,8.76],[80.00,8.94],[80.08,9.10],[80.08,9.32],[80.12,9.50],[80.32,9.50],[80.12,9.62],[79.95,9.66],[79.88,9.74],[80.03,9.82]];
const mannar = [[79.70,9.10],[79.76,9.12],[79.85,9.07],[79.95,8.97],[79.89,8.96],[79.80,9.02]];
const towns = [
  ['Colombo', 'Head office', 79.86, 6.93, -1], ['Kurunegala', 'Main store', 80.36, 7.49, 1], ['Kandy', 'Shop', 80.64, 7.20, 1],
  ['Galle', 'Shop', 80.24, 6.09, 1], ['Jaffna', 'Online order', 80.02, 9.68, -1], ['Trincomalee', 'Event hire', 81.19, 8.58, -1],
];
const at = ([lon, lat]) => [(lon - 79.05) * 118, (9.98 - lat) * 119];
const f = (n) => n.toFixed(1);

/** A smooth closed line through the points (Catmull-Rom). */
const shape = (points) => {
  const p = points.map(at);
  const n = p.length;
  let d = `M${p[0].map(f)}`;
  for (let i = 0; i < n; i += 1) {
    const [a, b, c, e] = [p[(i + n - 1) % n], p[i], p[(i + 1) % n], p[(i + 2) % n]];
    d += `C${f(b[0] + (c[0] - a[0]) / 7)},${f(b[1] + (c[1] - a[1]) / 7)} ${f(c[0] - (e[0] - b[0]) / 7)},${f(c[1] - (e[1] - b[1]) / 7)} ${c.map(f)}`;
  }
  return `${d}Z`;
};
const home = at(towns[0].slice(2, 4));
const routes = towns.slice(1).map(([, , lon, lat]) => {
  const [x, y] = at([lon, lat]);
  return `M${f(x)},${f(y)}Q${f((x + home[0]) / 2 + (y - home[1]) * 0.18)},${f((y + home[1]) / 2 - (x - home[0]) * 0.18)} ${home.map(f)}`;
});

export const island = `<figure class="island"><svg viewBox="0 0 350 500" role="img" aria-label="Map of Sri Lanka. An example business has a head office in Colombo, a store in Kurunegala, shops in Kandy and Galle, an online order from Jaffna and event hire in Trincomalee, all in one set of books.">
<defs><linearGradient id="land" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#2f97ea"/><stop offset=".5" stop-color="#0f5fae"/><stop offset="1" stop-color="#0a2f66"/></linearGradient>
<pattern id="dots" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r="1.1" fill="#fff" opacity=".3"/></pattern></defs>
<path class="land" d="${shape(coast)}${shape(mannar)}"/><path class="land-dots" d="${shape(coast)}"/>
${routes.map((d) => `<path class="route" d="${d}"/><path class="run" pathLength="100" d="${d}"/>`).join('')}
${towns.map(([name, what, lon, lat, side]) => {
  const [x, y] = at([lon, lat]);
  const text = `x="${f(x + side * 13)}"${side < 0 ? ' text-anchor="end"' : ''}`;
  return `<g class="town${['Colombo', 'Jaffna'].includes(name) ? ' sea' : ''}"><circle class="ping" cx="${f(x)}" cy="${f(y)}" r="6"/><circle cx="${f(x)}" cy="${f(y)}" r="5"/><text ${text} y="${f(y)}">${name}</text><text class="what" ${text} y="${f(y + 15)}">${what}</text></g>`;
}).join('')}
</svg><figcaption>An example: one business across the island, in one set of books.</figcaption></figure>`;
