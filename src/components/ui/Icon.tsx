import type { CSSProperties } from 'react';
import { ICONS, type IconName } from './iconPaths';

export type { IconName };

type Props = { name: IconName | string; size?: number; className?: string; style?: CSSProperties };

/** SVG icon. The path markup is a static constant from iconPaths.ts, never user data. */
export function Icon({ name, size = 18, className, style }: Props) {
  const d = (ICONS as Record<string, string>)[name] ?? ICONS.info;
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      style={style}
      dangerouslySetInnerHTML={{ __html: d }}
    />
  );
}
