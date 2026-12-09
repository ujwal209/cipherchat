export function Brand({ iconOnly = false }: { iconOnly?: boolean }) {
  return (
    <span className="brand">
      <span className="brand-mark" aria-hidden="true"><span className="brand-glyph" /></span>
      {!iconOnly && <span>CipherChat</span>}
    </span>
  );
}
