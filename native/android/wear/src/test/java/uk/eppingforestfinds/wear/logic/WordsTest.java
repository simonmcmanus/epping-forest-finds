package uk.eppingforestfinds.wear.logic;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class WordsTest {
    @Test
    public void arrivingAtATreeNamesItsSpecies() {
        assertEquals("You're at the oak", Words.atTree("Oak"));
        assertEquals("You're at the English oak", Words.atTree("English Oak, tag 4021"));
        assertEquals("You're at the tree", Words.atTree("Tag 4021"));
    }

    @Test
    public void aTreeRowCarriesItsTagOnce() {
        assertEquals("Oak, tag 4021", Words.findName(Samples.tree("a", 0, 0)));
        assertEquals("Lodge", Words.findName(Samples.place("Lodge", 0)));
    }

    @Test
    public void verifyingOpensTheTreeOnThePhone() {
        assertEquals("eppingforestfinds://open/nearby#tree=r12", OpenLinks.tree("tree:r12"));
        assertEquals("eppingforestfinds://open/nearby#tree=a%20b", OpenLinks.tree("a b"));
    }
}
