package ai.pazi.tristrflow.android;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.regex.Pattern;

/** Only an in-flight sign-in may exchange a callback. Neither bearer nor verifier goes in a URL. */
final class GoogleFlow {
    private static final String CALLBACK = "ai.pazi.tristrflow.android://google/callback";
    private static final Pattern VALUE = Pattern.compile("[a-zA-Z0-9_-]{43}");
    private static final long VALID_MS = 600_000;

    private static String randomValue() {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    private final String state, verifier;
    private final long issued;

    GoogleFlow() {
        this(randomValue(), randomValue(), System.currentTimeMillis());
    }

    private GoogleFlow(String state, String verifier, long issued) {
        this.state = state;
        this.verifier = verifier;
        this.issued = issued;
    }

    String serialize() {
        return state + "." + verifier + "." + issued;
    }

    static GoogleFlow parse(String value) {
        if (value == null) return null;
        String[] parts = value.split("[.]", -1);
        if (parts.length != 3 || !VALUE.matcher(parts[0]).matches() || !VALUE.matcher(parts[1]).matches()) return null;
        try {
            return new GoogleFlow(parts[0], parts[1], Long.parseLong(parts[2]));
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    String loginUrl() {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII));
            String challenge = Base64.getUrlEncoder().withoutPadding().encodeToString(digest);
            return Service.ORIGIN + "/login?mobile=android&state=" + state + "&challenge=" + challenge;
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    record Grant(String code, String verifier) {}

    Grant verify(String callback, long now) {
        if (now < issued || now - issued >= VALID_MS || callback == null || callback.length() > 200) return null;
        try {
            URI uri = URI.create(callback);
            if (!callback.startsWith(CALLBACK + "?") || uri.getRawFragment() != null) return null;
            String[] parts = uri.getRawQuery().split("&", -1);
            if (parts.length != 2) return null;
            String code = null;
            boolean found = false;
            for (String part : parts) {
                if (part.equals("state=" + state)) found = true;
                else if (part.startsWith("code=") && VALUE.matcher(part.substring(5)).matches()) code = part.substring(5);
                else return null;
            }
            return found && code != null ? new Grant(code, verifier) : null;
        } catch (IllegalArgumentException ignored) {
            return null;
        }
    }
}
