import { burn, cloudBill, money } from '../../engine/index.ts';
import { content, useGame } from '../../store/game.ts';
import { Card, CardHeader, ScreenTitle } from '../components.tsx';

export function CostsScreen() {
  const game = useGame((s) => s.game);
  if (!game) return null;
  const bill = cloudBill(game, content);
  const b = burn(game, content);
  const signed = Object.values(game.clients).filter((c) => c.signed);
  return (
    <div>
      <ScreenTitle title="Costs" subtitle="Charged weekly at a quarter of the monthly rate." />
      <div className="grid grid-cols-[1fr_360px] gap-6">
        <Card>
          <CardHeader
            title="Monthly cloud bill"
            aside={<span className="font-mono font-semibold">{money(bill.total)}</span>}
          />
          <table className="w-full text-sm">
            <tbody>
              {bill.resources.map((r) => (
                <tr
                  key={r.resourceId}
                  className="border-b border-slate-100 align-top last:border-0"
                >
                  <td className="w-48 px-4 py-3 font-mono text-[13px]">{r.name}</td>
                  <td className="px-4 py-3">
                    {r.lines.length === 0 ? (
                      <span className="text-slate-400">No charge</span>
                    ) : (
                      <ul className="space-y-0.5 text-slate-600">
                        {r.lines.map((l) => (
                          <li key={l.label} className="flex justify-between gap-4">
                            <span>{l.label}</span>
                            <span className="font-mono">{money(l.amount)}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className="w-28 px-4 py-3 text-right font-mono font-medium">
                    {money(r.total)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card className="h-fit">
          <CardHeader title="Cash flow (monthly)" />
          <dl className="space-y-2 px-4 py-4 text-sm">
            <Row label="Revenue: existing customers" value={money(game.revenueMonthly)} />
            {signed.map((c) => (
              <Row key={c.id} label={`Revenue: ${c.name}`} value={money(c.revenueMonthly)} />
            ))}
            <Row label="Salaries" value={money(-b.salaries)} />
            <Row label="Cloud bill" value={money(-b.cloud)} />
            <div className="border-t border-slate-200 pt-2">
              <Row label="Net per month" value={money(b.net)} strong />
            </div>
            <Row label="Cash now" value={money(game.cash)} />
            <Row
              label="Runway"
              value={b.runwayWeeks === null ? 'Not burning cash' : `${b.runwayWeeks} weeks`}
              strong
            />
          </dl>
          {game.priceMultiplier !== 1 && (
            <p className="border-t border-slate-100 px-4 py-3 text-xs text-slate-500">
              Nimbus prices are ×{game.priceMultiplier.toFixed(2)} of launch prices.
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex justify-between">
      <dt className="text-slate-600">{label}</dt>
      <dd className={strong ? 'font-mono font-semibold' : 'font-mono'}>{value}</dd>
    </div>
  );
}
