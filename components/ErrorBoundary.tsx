import { TriangleAlert } from "lucide-react-native";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";

import { reportRenderCrash } from "../services/monitoring";
import { Button } from "../vrms/ui/primitives";
import { ui } from "../vrms/ui/tokens";

type Props = { children: ReactNode; /** Leaves the screen that failed; left out on a tab's first screen. */ onBack?: () => void };

/** A screen that fails to draw shows this in its place, instead of closing the app. */
export class ErrorBoundary extends Component<Props, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[App] A screen failed to draw", error.message);
    reportRenderCrash(error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <View style={styles.page} accessibilityRole="alert">
        <View style={styles.well}>
          <TriangleAlert size={28} color={ui.lateFg} strokeWidth={2} />
        </View>
        <Text style={styles.title}>This screen stopped working</Text>
        <Text style={styles.body}>Anything already saved is still on this phone.</Text>
        <View style={styles.actions}>
          <Button label="Try again" onPress={() => this.setState({ failed: false })} />
          {this.props.onBack ? <Button label="Go back" tone="soft" onPress={this.props.onBack} /> : null}
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  page: { flex: 1, alignItems: "center", justifyContent: "center", padding: 32, backgroundColor: "#f2f4f8" },
  well: { width: 56, height: 56, borderRadius: 28, backgroundColor: ui.lateBg, alignItems: "center", justifyContent: "center" },
  title: { fontSize: 17, fontWeight: "700", color: ui.ink, marginTop: 14, textAlign: "center" },
  body: { fontSize: 14, lineHeight: 20, color: ui.body, marginTop: 4, textAlign: "center" },
  actions: { alignSelf: "stretch", gap: 10, marginTop: 20 },
});
