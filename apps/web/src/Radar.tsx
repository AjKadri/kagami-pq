/**
 * The team's keys as dots under a sweep. Pure CSS: each dot's state comes from
 * the same checks as the member cards, and a blocked key pings red.
 */
export type BlipState = "ok" | "bad" | "hold" | "wait";
export interface Blip { id: string; name: string; state: BlipState; detail: string }

/** Where each person sits: degrees clockwise from the top, and distance from the centre (0 to 1). */
const PLACE: Record<string, [angle: number, radius: number]> = {
  dana: [322, 0.5],
  ade: [48, 0.66],
  bea: [128, 0.5],
  cole: [214, 0.62],
  mallory: [272, 0.86],
};
/** One turn of the sweep, in seconds; the CSS uses the same figure. */
const TURN = 5;

export function Radar({ blips }: { blips: Blip[] }) {
  return (
    <div className="radar" role="img" aria-label={`Keys watched: ${blips.map((b) => `${b.name} ${b.detail}`).join(", ")}`}>
      <div className="rings" />
      <div className="sweep" />
      {blips.map((b) => {
        const [angle, radius] = PLACE[b.id]!;
        const rad = (angle * Math.PI) / 180;
        return (
          <div
            key={b.id}
            className={`blip ${b.state}${b.id === "mallory" ? " outsider-blip" : ""}`}
            style={{ left: `${50 + Math.sin(rad) * radius * 50}%`, top: `${50 - Math.cos(rad) * radius * 50}%` }}
          >
            {/* Lights up as the sweep passes. */}
            <i style={{ animationDelay: `${(angle / 360) * TURN - TURN}s` }} />
            <span>{b.name}</span>
          </div>
        );
      })}
    </div>
  );
}
