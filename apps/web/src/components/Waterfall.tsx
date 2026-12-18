import { inr, pct } from "@/lib/format";

type Props = {
  gross: number;
  cash: number;
  tdsProven: number;
  open: number;
  label?: string;
};

/** Accessible invoice equation: gross = cash + TDS credit proven + open. */
export function Waterfall({ gross, cash, tdsProven, open, label = "Invoice equation" }: Props) {
  const total = gross > 0 ? gross : 1;
  const share = (v: number) => Math.max(0, (v / total) * 100);
  return (
    <div className="waterfall">
      <div
        className="wf-bar"
        role="img"
        aria-label={`${label}: total invoiced ${inr(gross)} equals cash received ${inr(cash)}, plus TDS credit proven ${inr(tdsProven)}, plus open balance ${inr(open)}.`}
      >
        <span className="wf-seg wf-cash" style={{ width: `${share(cash)}%` }} />
        <span className="wf-seg wf-tds" style={{ width: `${share(tdsProven)}%` }} />
        <span className="wf-seg wf-open" style={{ width: `${share(open)}%` }} />
      </div>
      <div className="wf-legend" aria-hidden="true">
        <span className="wf-key">
          <span className="wf-swatch wf-cash" /> Cash received
        </span>
        <span className="wf-key">
          <span className="wf-swatch wf-tds" /> TDS credit proven
        </span>
        <span className="wf-key">
          <span className="wf-swatch wf-open" /> Open balance
        </span>
      </div>
      <div className="wf-rows">
        <div className="wf-row is-total">
          <span>Total invoiced</span>
          <span className="wf-amt">{inr(gross)}</span>
          <span className="wf-share">100%</span>
        </div>
        <div className="wf-row">
          <span>Cash received</span>
          <span className="wf-amt">{inr(cash)}</span>
          <span className="wf-share">{pct(cash, total)}</span>
        </div>
        <div className="wf-row">
          <span>TDS credit proven in 26AS / Form 168</span>
          <span className="wf-amt">{inr(tdsProven)}</span>
          <span className="wf-share">{pct(tdsProven, total)}</span>
        </div>
        <div className="wf-row">
          <span>Open balance</span>
          <span className="wf-amt">{inr(open)}</span>
          <span className="wf-share">{pct(open, total)}</span>
        </div>
      </div>
    </div>
  );
}
