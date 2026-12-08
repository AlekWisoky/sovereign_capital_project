import React from "react";
import type { VicXAutoTradingStatus } from "../../utils/command";

export type VicXStatusPanelProps = {
  status: VicXAutoTradingStatus;
  accentColor: string;
  mutedColor: string;
  surfaceColor: string;
  borderColor: string;
  ViewComponent: React.ElementType;
  TextComponent: React.ElementType;
};

export function VicXStatusPanel({
  status,
  accentColor,
  mutedColor,
  surfaceColor,
  borderColor,
  ViewComponent,
  TextComponent,
}: VicXStatusPanelProps) {
  return React.createElement(
    ViewComponent,
    {
      accessibilityLabel: `VicX backend status: ${status.label}`,
      style: {
        marginTop: 12,
        padding: 12,
        borderRadius: 12,
        backgroundColor: surfaceColor,
        borderWidth: 1,
        borderColor: accentColor || borderColor,
      },
    },
    React.createElement(
      TextComponent,
      { style: { color: mutedColor, fontFamily: "monospace", fontSize: 11 } },
      "VicX · Backend Runtime Truth",
    ),
    React.createElement(
      TextComponent,
      {
        accessibilityRole: "text",
        accessibilityLiveRegion: "polite",
        style: { color: accentColor, marginTop: 6, fontWeight: "900" },
      },
      status.label,
    ),
    React.createElement(
      TextComponent,
      { style: { color: mutedColor, marginTop: 4, fontSize: 13, lineHeight: 18 } },
      status.detail,
    ),
  );
}
