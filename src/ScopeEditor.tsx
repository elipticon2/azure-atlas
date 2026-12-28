import { PencilSimpleIcon } from '@phosphor-icons/react';
import { useState } from 'react';

interface Props {
  /** The scope as shown in the bar. */
  name: string;
  /** The scope as text to edit. */
  value: string;
  loading: boolean;
  /** Resolves to true once the new scope is loaded. */
  onChange: (scope: string) => Promise<boolean>;
  onCancel: () => void;
}

/** Shows the loaded scope and lets the user load another one with the same token. */
export function ScopeEditor({ name, value, loading, onChange, onCancel }: Props) {
  const [draft, setDraft] = useState<string | null>(null);

  if (draft === null) {
    return (
      <button type="button" className="scope" title="Change scope" aria-label={`Change scope, now ${name}`} onClick={() => setDraft(value)}>
        <small>Scope</small>
        <span>{name}</span>
        <PencilSimpleIcon size={16} />
      </button>
    );
  }

  function cancel() {
    if (loading) onCancel();
    setDraft(null);
  }

  return (
    <form
      className="scope-form"
      onSubmit={(event) => {
        event.preventDefault();
        void onChange(draft).then((done) => done && setDraft(null));
      }}
      onKeyDown={(event) => event.key === 'Escape' && cancel()}
    >
      <input
        type="text"
        aria-label="Scope: a subscription ID, resource group path or Azure portal link"
        autoComplete="off"
        spellCheck={false}
        required
        autoFocus
        onFocus={(event) => event.target.select()}
        value={draft}
        onChange={(event) => setDraft(event.target.value)}
      />
      <button type="submit" className="go" disabled={loading}>
        {loading ? 'Loading' : 'Load scope'}
      </button>
      <button type="button" onClick={cancel}>
        Cancel
      </button>
    </form>
  );
}
