export function createNativeAuthoringBenchmarkFixtures() {
  const qss = createQssFixture()
  const sections = Array.from({ length: 24 }, (_, index) => ({
    id: index,
    title: `Section ${index}`,
    poster: `ui/poster-${index}.png`,
  }))
  const projectFiles = Array.from({ length: 6 }, (_, index) => ({
    filePath: `bench/project/menu-${index}.qss`,
    languageId: 'qua-style',
    source: qss,
    uri: `file:///bench/project/menu-${index}.qss`,
    version: 1,
  }))
  return { projectFiles, qss, sections }
}

function createQssFixture(): string {
  const rules = Array.from({ length: 24 }, (_, index) => `
Panel.card${index} {
  background-color: #10141f;
  background-image: asset("ui/card-${index}.png");
  background-position: ${index % 2 === 0 ? 'center top' : 'right bottom'};
  background-size: ${index % 2 === 0 ? 'cover' : 'contain'};
  border-color: #31415f;
  border-radius: ${6 + (index % 4)}px;
  border-width: 1px;
  opacity: ${index % 3 === 0 ? '0.94' : '1'};
}

#open-section-${index} {
  border-color: #506080;
}

Panel.card${index} Text, Button:hover {
  color: #f6f8ff;
  font-family: "Inter";
  font-size: ${18 + (index % 3)}px;
  font-weight: ${index % 2 === 0 ? '600' : '500'};
  line-height: 1.2;
  text-align: left;
}

Image.poster {
  object-fit: cover;
}
`).join('\n')

  return `
@tokens "./theme.tokens.json";
@media (orientation: landscape) {
  Panel {
    border-width: 1px;
  }
}

${rules}
`.trimStart()
}
