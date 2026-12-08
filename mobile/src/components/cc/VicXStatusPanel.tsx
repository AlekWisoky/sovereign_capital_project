import React from "react";
import { Text, View } from "react-native";
import type { VicXAutoTradingStatus } from "../../utils/command";

export type VicXStatusPanelProps = {
  status: VicXAutoTradingStatus;
  accentColor: string;
  mutedColor: string;
  surfaceColor: string;
  borderColor: string;
};

export function VicXStatusPanel({
  status,
  accentColor,
  mutedColor,
  surfaceColor,
  borderColor,
}: VicXStatusPanelProps) {
  return (
    <View
      accessibilityLabel={`VicX backend status: ${status.label}`}
      style={{
        marginTop: 12,
        padding: 12,
        borderRadius: 12,
        backgroundColor: surfaceColor,
        borderWidth: 1,
        borderColor: accentColor || borderColor,
      }}
    >
      <Text style={{ color: mutedColor, fontFamily: "monospace", fontSize: 11 }}>
        VicX · Backend Runtime Truth
      </Text>
      <Text
        accessibilityRole="text"
        accessibilityLiveRegion="polite"
        style={{ color: accentColor, marginTop: 6, fontWeight: "900" }}
      >
        {status.label}
      </Text>
      <Text style={{ color: mutedColor, marginTop: 4, fontSize: 13, lineHeight: 18 }}>
        {status.detail}
      </Text>
    </View>
  );
}
