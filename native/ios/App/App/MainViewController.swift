import Capacitor

/// The app's root view: Capacitor's bridge plus the plugins that live in this app target rather
/// than in an npm package.
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(ForestWidgetPlugin())
        bridge?.registerPluginInstance(ForestHeadingPlugin())
        bridge?.registerPluginInstance(ForestAuthSessionPlugin())
        bridge?.registerPluginInstance(ForestIntentsPlugin())
        bridge?.registerPluginInstance(ForestShortcutsPlugin())
        bridge?.registerPluginInstance(ForestWatchPlugin())
        bridge?.registerPluginInstance(ForestAlertsPlugin())
        bridge?.registerPluginInstance(ForestWalkRecorderPlugin())
        bridge?.registerPluginInstance(ForestWalkActivityPlugin())
    }
}
