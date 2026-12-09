export function UploadStatus({ progress, label, finishing }: { progress: number; label: string; finishing: string }) {
  const transferring = progress > 0 && progress < 100;
  const state = transferring ? label : progress >= 100 ? finishing : "Starting upload";
  return <div className="upload-status">
    <div className="upload-status-label">
      <span role="status">{state}</span>
      {transferring && <span aria-hidden="true">{progress}%</span>}
    </div>
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100}
      aria-valuenow={transferring ? progress : undefined} aria-valuetext={transferring ? undefined : state}
      className="upload-meter" data-busy={!transferring || undefined}>
      <i style={transferring ? { width: `${progress}%` } : undefined} />
    </div>
  </div>;
}
