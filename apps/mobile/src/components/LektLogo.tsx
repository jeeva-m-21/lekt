import React from "react";
import Svg, { Path, Rect } from "react-native-svg";

export function LektLogo({ size = 24 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 32 32" fill="none">
      <Rect
        x="0.5"
        y="0.5"
        width="31"
        height="31"
        rx="8"
        fill="#171614"
        stroke="#2A2825"
        strokeWidth="1"
      />
      <Path
        d="M8 7.5C8 6.67157 8.67157 6 9.5 6H19L24 11V24.5C24 25.3284 23.3284 26 22.5 26H9.5C8.67157 26 8 25.3284 8 24.5V7.5Z"
        fill="#FAF8F4"
      />
      <Path
        d="M8 7.5C8 6.67157 8.67157 6 9.5 6H10V26H9.5C8.67157 26 8 25.3284 8 24.5V7.5Z"
        fill="#D6D1C7"
      />
      <Path
        d="M19 6L24 11H20C19.4477 11 19 10.5523 19 10V6Z"
        fill="#D6D1C7"
      />
      <Rect x="12" y="14" width="9.5" height="2.5" rx="1.25" fill="#E5A93C" />
      <Rect x="12" y="19" width="7" height="2.5" rx="1.25" fill="#292524" />
    </Svg>
  );
}
