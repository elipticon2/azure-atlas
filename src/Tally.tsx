import type { Related } from './graph';

/** How many resources a selection reaches in each direction, directly or indirectly. */
export function Tally({ related }: { related: Related }) {
  const access = new Set(related.hasAccessTo.map(({ other }) => other)).size;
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
      {access > 0 && (
        <div className="access">
          <dt>Has access to</dt>
          <dd>{access}</dd>
        </div>
      )}
    </dl>
  );
}
