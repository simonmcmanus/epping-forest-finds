package uk.eppingforestfinds.core;

import java.util.List;
import java.util.Map;

/** Reading parsed JSON; a value of the wrong shape reads as absent. */
final class Values {
    private Values() {}

    static Map<?, ?> object(String json) {
        if (json == null) return null;
        try {
            Object value = Json.parse(json);
            return value instanceof Map ? (Map<?, ?>) value : null;
        } catch (IllegalArgumentException malformed) {
            return null;
        }
    }

    static String text(Object value) {
        return value instanceof String ? (String) value : null;
    }

    static Double number(Object value) {
        return value instanceof Double ? (Double) value : null;
    }

    static Long whole(Object value) {
        return value instanceof Double ? ((Double) value).longValue() : null;
    }

    static int count(Object value, int otherwise) {
        return value instanceof Double ? ((Double) value).intValue() : otherwise;
    }

    static boolean yes(Object value) {
        return Boolean.TRUE.equals(value);
    }

    static List<?> list(Object value) {
        return value instanceof List ? (List<?>) value : null;
    }
}
