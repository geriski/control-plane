import { useGame } from '../../store/game.ts';
import { ChangeLog, EvidenceList, FilterBar, useEvidenceFilter } from '../EvidenceTable.tsx';
import { Card, CardHeader, ScreenTitle } from '../components.tsx';

export function EvidenceScreen() {
  const game = useGame((s) => s.game)!;
  const [filter, setFilter] = useEvidenceFilter(game);
  return (
    <div>
      <ScreenTitle
        title="Evidence locker"
        subtitle="Every record your controls have produced, and every change made to your account. This is what the auditor will ask for."
        aside={<FilterBar game={game} filter={filter} setFilter={setFilter} />}
      />
      <div className="space-y-6">
        <Card className="overflow-hidden">
          <CardHeader title="Evidence records" />
          <EvidenceList game={game} filter={filter} />
        </Card>
        <Card className="overflow-hidden">
          <CardHeader title="Change records" />
          <ChangeLog game={game} filter={filter} />
        </Card>
      </div>
    </div>
  );
}
