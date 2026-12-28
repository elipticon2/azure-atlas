import { ArrowsOutCardinalIcon, CrosshairIcon, StackIcon } from '@phosphor-icons/react';

/** What can be done with the selected resource. */
export interface ResourceActions {
  /** Missing when the view already shows just this resource and its connections. */
  onIsolate?: () => void;
  /** Only in an isolated view, for a resource in it that has not been expanded yet. */
  onExpand?: () => void;
  /** How many resources expanding would add. */
  more: number;
  onShowAll?: () => void;
}

export function Actions({ onIsolate, onExpand, more, onShowAll }: ResourceActions) {
  return (
    <>
      {onExpand && (
        <button type="button" className="main" onClick={onExpand} disabled={more === 0}>
          <ArrowsOutCardinalIcon size={16} />
          {more === 0 ? 'Nothing more to expand' : 'Expand'}
          {more > 0 && <span className="total">+{more}</span>}
        </button>
      )}
      {onIsolate && (
        <button type="button" className={onExpand ? undefined : 'main'} onClick={onIsolate}>
          <CrosshairIcon size={16} /> Isolate
        </button>
      )}
      {!onIsolate && onShowAll && (
        <button type="button" onClick={onShowAll}>
          <StackIcon size={16} /> Show all
        </button>
      )}
    </>
  );
}
