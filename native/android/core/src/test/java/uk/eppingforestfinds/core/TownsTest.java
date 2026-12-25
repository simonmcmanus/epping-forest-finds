package uk.eppingforestfinds.core;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class TownsTest {
    @Test
    public void namesTheTownAroundAPosition() {
        Towns towns = Towns.parse("{\"towns\":[{\"name\":\"Loughton\",\"polygons\":[[[0,51],[1,51],[1,52],[0,52],[0,51]]]}]}");
        assertEquals("Loughton", towns.nameAt(51.5, 0.5));
        assertNull(towns.nameAt(51.5, 1.5));
        assertNull(Towns.parse("oops").nameAt(51.5, 0.5));
    }
}
