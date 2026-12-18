import type { CSSProperties } from 'react';
import { useBrandIcon, useChristmasTheme } from '../lib/holiday';

/** Compact circular Auralis buffering spinner (pure CSS around the logo). */
export function AuralisSpinner({
  size = 64,
  label = 'Loading',
  className = '',
}: {
  size?: number;
  label?: string;
  className?: string;
}) {
  const christmas = useChristmasTheme();
  const brandIcon = useBrandIcon();
  return (
    <span
      className={`auralis-spinner ${className}`}
      style={{ '--spin-size': `${size}px` } as CSSProperties}
      role="status"
      aria-label={label}
    >
      <span className="auralis-spinner-ring" />
      {christmas ? (
        <img className="auralis-spinner-logo auralis-spinner-img" src={brandIcon} alt="" draggable={false} />
      ) : (
      <svg className="auralis-spinner-logo" viewBox="130 122 356 296" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <path className="al-green" d="M 361.5 191.0 Q 338.0 137.0 307.5 137.5 Q 277.0 138.0 235.0 232.0 Q 193.0 326.0 180.5 327.5 Q 168.0 329.0 163.0 332.5 Q 158.0 336.0 153.0 344.0 Q 148.0 352.0 148.0 364.0 Q 148.0 376.0 150.0 380.5 Q 152.0 385.0 158.0 391.0 Q 164.0 397.0 171.5 400.0 Q 179.0 403.0 187.5 402.5 Q 196.0 402.0 201.5 399.5 Q 207.0 397.0 213.0 391.0 Q 219.0 385.0 243.0 308.0 Q 267.0 231.0 272.0 225.5 Q 277.0 220.0 286.0 221.0 Q 295.0 222.0 301.0 208.0 Q 307.0 194.0 317.5 217.5 Q 328.0 241.0 344.0 250.0 Q 360.0 259.0 364.5 263.5 Q 369.0 268.0 369.5 274.5 Q 370.0 281.0 368.5 284.5 Q 367.0 288.0 359.5 293.0 Q 352.0 298.0 357.0 311.5 Q 362.0 325.0 364.0 325.0 Q 366.0 325.0 372.0 318.5 Q 378.0 312.0 382.5 302.0 Q 387.0 292.0 388.0 285.0 Q 389.0 278.0 387.0 261.5 Q 385.0 245.0 361.5 191.0 Z" />
        <path className="al-green al-arc-1" d="M 390.0 212.5 Q 384.0 207.0 393.0 233.0 Q 402.0 259.0 402.5 273.0 Q 403.0 287.0 397.5 302.0 Q 392.0 317.0 380.5 328.5 Q 369.0 340.0 371.0 345.5 Q 373.0 351.0 378.0 348.5 Q 383.0 346.0 393.0 334.5 Q 403.0 323.0 407.5 313.0 Q 412.0 303.0 414.0 292.0 Q 416.0 281.0 415.5 271.0 Q 415.0 261.0 411.0 248.0 Q 407.0 235.0 401.5 226.5 Q 396.0 218.0 390.0 212.5 Z" />
        <path className="al-green al-arc-2" d="M 378.0 173.0 Q 366.0 168.0 369.0 175.5 Q 372.0 183.0 383.0 189.5 Q 394.0 196.0 403.0 205.5 Q 412.0 215.0 418.5 227.5 Q 425.0 240.0 427.5 251.0 Q 430.0 262.0 430.0 275.0 Q 430.0 288.0 426.5 301.5 Q 423.0 315.0 415.0 328.5 Q 407.0 342.0 393.5 353.5 Q 380.0 365.0 381.5 370.0 Q 383.0 375.0 385.0 375.5 Q 387.0 376.0 402.0 363.0 Q 417.0 350.0 425.0 337.0 Q 433.0 324.0 437.5 308.0 Q 442.0 292.0 442.0 275.0 Q 442.0 258.0 437.0 241.0 Q 432.0 224.0 424.5 212.5 Q 417.0 201.0 403.5 189.5 Q 390.0 178.0 378.0 173.0 Z" />
        <path className="al-green al-arc-3" d="M 362.0 139.5 Q 353.0 138.0 356.0 144.5 Q 359.0 151.0 379.5 159.0 Q 400.0 167.0 412.5 177.5 Q 425.0 188.0 436.5 206.0 Q 448.0 224.0 452.0 238.0 Q 456.0 252.0 456.5 271.5 Q 457.0 291.0 452.5 308.5 Q 448.0 326.0 438.0 342.5 Q 428.0 359.0 419.5 367.5 Q 411.0 376.0 400.5 383.0 Q 390.0 390.0 391.5 394.5 Q 393.0 399.0 395.0 400.0 Q 397.0 401.0 413.5 388.5 Q 430.0 376.0 443.5 356.0 Q 457.0 336.0 463.0 315.5 Q 469.0 295.0 469.0 274.5 Q 469.0 254.0 463.5 235.0 Q 458.0 216.0 448.0 200.0 Q 438.0 184.0 427.0 173.5 Q 416.0 163.0 407.5 157.5 Q 399.0 152.0 385.0 146.5 Q 371.0 141.0 362.0 139.5 Z" />
        <path className="al-green" d="M 437.5 400.5 Q 452.0 400.0 447.5 391.0 Q 443.0 382.0 433.0 391.5 Q 423.0 401.0 437.5 400.5 Z" />
        <path className="al-white" d="M 291.5 242.0 Q 288.0 241.0 286.0 243.5 Q 284.0 246.0 284.0 277.0 Q 284.0 308.0 287.5 310.0 Q 291.0 312.0 318.5 295.5 Q 346.0 279.0 346.0 276.5 Q 346.0 274.0 320.5 258.5 Q 295.0 243.0 291.5 242.0 Z" />
      </svg>
      )}
    </span>
  );
}

export function AuralisBuffering({ size = 76 }: { size?: number }) {
  return (
    <div className="auralis-buffering" role="status" aria-live="polite">
      <AuralisSpinner size={size} label="Buffering track" />
      <span>Buffering track…</span>
    </div>
  );
}
