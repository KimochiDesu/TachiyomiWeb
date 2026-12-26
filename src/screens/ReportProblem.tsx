// Report a problem: what went wrong, in the person's words, with a debug report. To the server's admins, or as a file.
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Icon, TopBar } from '../components/ui';
import { debugReport } from '../lib/debugLog';
import { errorMessage, toast } from '../lib/store';

export default function ReportProblem() {
  const nav = useNavigate();
  const from = (useLocation().state as { from?: string } | null)?.from;
  const [text, setText] = useState('');
  const [report, setReport] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    debugReport(from).then(setReport, (e) => setReport(`The report couldn't be put together: ${errorMessage(e)}`));
  }, [from]);

  const whole = () => `== What happened ==\n${text.trim() || '(nothing written)'}\n\n${report}\n`;
  const sendIt = async () => {
    setBusy(true);
    try {
      const r = await fetch('/__problem', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ app: 'website', text, report }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`);
      toast('Sent. Thank you!');
      nav(-1);
    } catch (e) {
      toast(`${errorMessage(e)}. You can save it as a file instead.`);
      setBusy(false);
    }
  };
  const save = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([whole()], { type: 'text/plain' }));
    a.download = `tachiyomi-web-report-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
  };
  const copy = () => navigator.clipboard.writeText(whole()).then(() => toast('Copied'), () => toast("Couldn't copy it: save it as a file"));

  return (
    <div className="no-nav-page">
      <TopBar back title="Report a problem" />
      <div className="narrow" style={{ padding: '0 16px 48px' }}>
        <label className="field-label" htmlFor="problem-text">
          What went wrong?
        </label>
        <textarea
          id="problem-text"
          className="textfield"
          rows={6}
          maxLength={4000}
          autoFocus
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="What you did, what happened, and what you expected. Name the series or source if it's about one."
        />
        <p className="muted small-text">
          A debug report goes with it: versions, your settings and the last errors, which can name series you opened. Passwords, keys and email addresses are
          taken out. The admins already see errors the site noticed by itself; what you were doing is what helps most.
        </p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '16px 0' }}>
          <button className="btn filled" disabled={busy || !text.trim() || !report} onClick={() => void sendIt()}>
            <Icon name="send" /> Send to this server's admins
          </button>
          <button className="btn tonal" disabled={!report} onClick={save}>
            <Icon name="download" /> Save as a file
          </button>
          <button className="btn text" disabled={!report} onClick={() => void copy()}>
            Copy
          </button>
        </div>
        <details>
          <summary style={{ cursor: 'pointer', padding: '8px 0' }}>See what's in the report</summary>
          <pre className="small-text" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', maxHeight: '50vh', overflow: 'auto' }}>
            {report}
          </pre>
        </details>
        <p className="muted small-text">
          Do you run this server yourself? Save the file and attach it to an{' '}
          <a href="https://github.com/KimochiDesu/TachiyomiWeb/issues/new" target="_blank" rel="noopener">
            issue on GitHub
          </a>
          . Everyone can read those, so look through it first.
        </p>
      </div>
    </div>
  );
}
