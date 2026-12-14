import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

final class Importer {
    String read(Path path) {
        try {
            return Files.readString(path);
        } catch (IOException e) {
        }
        return "";
    }

    String readOrThrow(Path path) {
        try {
            return Files.readString(path);
        } catch (IOException e) {
            throw new IllegalStateException("cannot read " + path, e);
        }
    }
}
