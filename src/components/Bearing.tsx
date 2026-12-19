// Exploded illustration of a sealed bearing from the sample BOM. Not to scale.
const steel = "#3d4341";
const dark = "#222624";
const edge = "#edeee6";
const orange = "#ff642b";
const front = (r: number) => r * 0.54;

function Ring({
  x,
  width,
  r,
  bore,
  seal = false,
}: {
  x: number;
  width: number;
  r: number;
  bore: number;
  seal?: boolean;
}) {
  const face = (radius: number) =>
    `M0 ${-radius} a${front(radius)} ${radius} 0 1 1 0 ${2 * radius} a${front(radius)} ${radius} 0 1 1 0 ${-2 * radius}Z`;
  return (
    <g transform={`translate(${x} 0)`}>
      <path
        fill={seal ? "#b03f13" : steel}
        d={`M0 ${-r} h${width} a${front(r)} ${r} 0 0 1 0 ${2 * r} h${-width} a${front(r)} ${r} 0 0 0 0 ${-2 * r}Z`}
      />
      <clipPath id={`bore-${x}-${bore}`}>
        <ellipse rx={front(bore)} ry={bore} />
      </clipPath>
      <path
        clipPath={`url(#bore-${x}-${bore})`}
        fill={dark}
        d={`M0 ${-bore} h${width} a${front(bore)} ${bore} 0 0 0 0 ${2 * bore} h${-width} a${front(bore)} ${bore} 0 0 1 0 ${-2 * bore}Z`}
      />
      {!seal && (
        <g stroke="#909891" strokeWidth=".65">
          {[0.08, 0.9].map((t) => (
            <path key={t} d={`M${width * t} ${-r} a${front(r)} ${r} 0 0 1 0 ${2 * r}`} />
          ))}
          {Array.from({ length: 26 }, (_, i) => {
            const a = 0.25 + i * 0.04;
            return (
              <path
                key={i}
                d={`M${(front(r) * Math.cos(a)).toFixed(2)} ${(r * Math.sin(a)).toFixed(2)}h${width}`}
              />
            );
          })}
        </g>
      )}
      <path fill={seal ? orange : steel} fillRule="evenodd" d={face(r) + face(bore)} />
      <ellipse rx={front(r - 3)} ry={r - 3} stroke={seal ? "#803715" : "#979c98"} />
      <ellipse rx={front(bore + 3)} ry={bore + 3} stroke={seal ? "#803715" : "#979c98"} />
    </g>
  );
}

export function Bearing() {
  return (
    <svg viewBox="0 0 460 288" fill="none" stroke={edge} strokeWidth="1.1" aria-hidden="true">
      <defs>
        <pattern id="grid" width="30" height="30" patternUnits="userSpaceOnUse">
          <path d="M30 0H0V30" stroke="#373a37" />
        </pattern>
      </defs>
      <rect width="100%" height="100%" fill="url(#grid)" />
      <g stroke="#939c98" strokeWidth=".8">
        <path d="M32 54H141L207 107M428 231H339L278 171" />
        <circle cx="29" cy="54" r="3" />
        <circle cx="431" cy="231" r="3" />
      </g>
      <g transform="translate(212 149) rotate(-21)">
        <g stroke="#a9b1ab" strokeDasharray="10 4 2 4" strokeWidth=".9">
          <path d="M-218 0H247M19-135V132M-111-80H149M-111 80H149" />
          <ellipse rx="64" ry="119" cx="19" strokeDasharray="3 5" />
        </g>
        <Ring x={133} width={6} r={88} bore={62} seal />
        <Ring x={-7} width={53} r={106} bore={89} />
        <clipPath id="outer-race">
          <ellipse cx="-7" rx={front(89)} ry={89} />
        </clipPath>
        <g clipPath="url(#outer-race)">
          <g transform="translate(5 0)">
            {Array.from({ length: 11 }, (_, i) => {
              const a = (i * 2 * Math.PI) / 11;
              return (
                <g
                  key={i}
                  transform={`translate(${(front(75.5) * Math.cos(a)).toFixed(2)} ${(75.5 * Math.sin(a)).toFixed(2)})`}
                >
                  <circle r="13" fill={steel} />
                  <path d="M-10-1Q-9-9-2-10" strokeWidth="2" strokeLinecap="round" />
                  <path d="M-2 9Q8 11 10 0" stroke={dark} strokeWidth="4" />
                </g>
              );
            })}
          </g>
          <Ring x={-7} width={53} r={62} bore={48} />
        </g>
        <Ring x={-101} width={6} r={88} bore={62} seal />
      </g>
    </svg>
  );
}
