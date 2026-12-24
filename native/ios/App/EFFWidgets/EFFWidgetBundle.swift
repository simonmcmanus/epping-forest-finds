import SwiftUI
import WidgetKit

@main
struct EFFWidgetBundle: WidgetBundle {
    var body: some Widget {
        // AroundYouWidget() is left out until the App Group group.uk.eppingforestfinds.app is on both App IDs
        // (spec/spec-native.md "iPhone widgets").
        ForestWalkLiveActivity()
    }
}
