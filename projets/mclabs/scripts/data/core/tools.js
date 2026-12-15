// Tool registry and sidebar folder tree.
(() => {
  const App = (window.MCSM ||= {});
  const tree = [
    {
      id: 'files', labelKey: 'folder.files', tools: [
        { id: 'converter' },
        { id: 'optimizer' }
      ]
    },
    {
      id: 'datapack', labelKey: 'folder.datapack', tools: [
        {
          id: 'structure', labelKey: 'folder.structure', tools: [
            { id: 'split' }
          ]
        },
        { id: 'blank' }
      ]
    }
  ];

  function flatten(nodes) {
    const out = [];
    for (const node of nodes) {
      for (const child of node.tools || []) {
        if (child.tools) out.push(...flatten([child]));
        else out.push(child);
      }
    }
    return out;
  }

  const list = flatten(tree);
  App.Tools = {
    tree,
    list,
    get(id) { return list.find(t => t.id === id) || null; },
    exists(id) { return list.some(t => t.id === id); },
    name(id) { return App.I18n.t(`tool.${id}.name`); },
    path(id) { return App.I18n.t(`tool.${id}.path`); }
  };
})();
