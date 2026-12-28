import type { Related } from './Details';

/** How many resources a selection reaches in each direction, directly or indirectly. */
export function Tally({ related }: { related: Related }) {
  return (
    <dl className="tally">
      <div>
        <dt>Depends on</dt>
        <dd>{related.dependencies.size}</dd>
      </div>
      <div className="needed">
        <dt>Needed by</dt>
        <dd>{related.dependents.size}</dd>
      </div>
    </dl>
  );
}
