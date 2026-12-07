import React from "react";
import Svg, { Circle, Path, Rect } from "react-native-svg";

/** Lekt brand mark: margin-rule stem, amber takeaway line, and the 30-second "hook" dot. */
export function LektLogo({ size = 24 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 1024 1024">
      <Rect width="1024" height="1024" rx="232" fill="#1A1816" />
      <Path d="M332 268h112v372H332z" fill="#F4F1EA" />
      <Path d="M332 640h360a52 52 0 0 1 0 104H332z" fill="#E5A93C" />
      <Circle cx="640" cy="320" r="52" fill="#F4F1EA" />
    </Svg>
  );
}
