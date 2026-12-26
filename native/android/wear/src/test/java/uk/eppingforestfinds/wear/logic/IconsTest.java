package uk.eppingforestfinds.wear.logic;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class IconsTest {
    @Test
    public void everyKeyTheAppSendsFindsItsPictureWhateverItsCase() {
        assertEquals("place_wwii", Icons.drawableName("wwII"));
        assertEquals("place_tree_english_oak", Icons.drawableName("tree-english-oak"));
        assertEquals("place_walking_large", Icons.drawableName("walking-large"));
        assertEquals("walking", Icons.drawableName("walking"));
        assertNull(Icons.drawableName(null));
    }
}
