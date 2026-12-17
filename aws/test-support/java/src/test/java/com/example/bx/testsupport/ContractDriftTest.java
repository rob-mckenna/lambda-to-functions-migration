package com.example.bx.testsupport;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.Test;

/** The recorder's tables are copies of the golden-file contract; they fail here if the contract moves. */
class ContractDriftTest {
    private static final Path ROOT = Path.of("..", "..", "..");
    private static final Pattern NAMES = Pattern.compile("`([^`]+)`");

    private static String read(String relative) throws IOException {
        return Files.readString(ROOT.resolve(relative), StandardCharsets.UTF_8);
    }

    private static List<String> names(String cell) {
        List<String> out = new ArrayList<>();
        Matcher m = NAMES.matcher(cell);
        while (m.find()) {
            out.add(m.group(1));
        }
        return out;
    }

    private static List<List<String>> rows(String section) {
        List<List<String>> rows = new ArrayList<>();
        for (String line : section.split("\n")) {
            if (line.startsWith("|") && !line.matches("^\\|[-| ]+\\|$")) {
                rows.add(java.util.Arrays.stream(line.substring(1, line.length() - 1).split("\\|")).map(String::trim).toList());
            }
        }
        return rows.subList(1, rows.size());
    }

    private static String between(String text, String from, String to) {
        int start = text.indexOf(from);
        return text.substring(start, text.indexOf(to, start));
    }

    @Test
    void effectKindsAndSortIdentitiesMatchTheGoldenReadme() throws IOException {
        String readme = read("tests/golden/README.md");
        List<String> kinds = rows(between(readme, "\n## Effects\n", "\n## Parity rules")).stream().map(row -> names(row.get(0)).get(0)).toList();
        assertEquals(kinds, EffectsRecorder.EFFECT_KINDS);

        Map<String, List<String>> identity = new LinkedHashMap<>();
        for (List<String> row : rows(readme.substring(readme.indexOf("| `kind` | Sort identity |"), readme.indexOf("\n## Checks")))) {
            identity.put(names(row.get(0)).get(0), row.get(1).startsWith("none") ? List.of() : names(row.get(1)));
        }
        assertEquals(identity, Map.copyOf(EffectsRecorder.SORT_IDENTITY));
    }

    @Test
    void theScenarioCatalogueMatchesScenariosMd() throws IOException {
        String scenarios = read("tests/scenarios.md");
        Map<String, List<String>> catalogue = new LinkedHashMap<>();
        for (List<String> row : rows(between(scenarios, "\n## Scenario catalogue\n", "\n## Hazard matrix"))) {
            catalogue.put(names(row.get(0)).get(0), names(row.get(2)));
        }
        assertEquals(catalogue, Map.copyOf(EffectsRecorder.CATALOGUE));
    }
}
