// ── Guards of Atlantis II – Turn Tracker ─────────────────────────────────
// Characters module — character data and lookup functions

window.GoA = window.GoA || {};

// ── Character roster ──────────────────────────────────────────────────────
GoA.CHARACTERS = [
  { id: 'arien', name: 'Arien', subtitle: 'the Tidemaster', accent: '#4A9BB5', roles: ['Tactician', 'Disabler', 'Durable', 'Pusher'] },
  { id: 'bain', name: 'Bain', subtitle: 'the Bounty Hunter', accent: '#B03050', roles: ['Tactician', 'Sniper', 'Healer', 'Farming', 'Durable'] },
  { id: 'brogan', name: 'Brogan', subtitle: 'the Destroyer', accent: '#C88030', roles: ['Durable', 'Disabler', 'Pusher', 'Farming'] },
  { id: 'brynn', name: 'Brynn', subtitle: 'the Seeker', accent: '#C87840', roles: ['Tactician', 'Damager', 'Durable'] },
  { id: 'cutter', name: 'Cutter', subtitle: 'the Sky Pirate', accent: '#3AACCC', roles: ['Tactician', 'Disabler', 'Farming'] },
  { id: 'dodger', name: 'Dodger', subtitle: 'the Warlock', accent: '#A02030', roles: ['Damager', 'Sniper', 'Pusher', 'Farming', 'Disabler'] },
  { id: 'emmit', name: 'Emmitt', subtitle: 'the Traveler', special: '⏪', accent: '#4090D0', roles: ['Melee', 'Tactician', 'Durable', 'Disabler', 'Tokens'] },
  { id: 'garrus', name: 'Garrus', subtitle: 'the Gladiator', accent: '#C03030', roles: ['Disabler', 'Durable', 'Tactician'] },
  { id: 'gydion', name: 'Gydion', subtitle: 'the Archwizard', accent: '#C8A030', roles: ['Sniper', 'Tactician', 'Farming', 'Damager', 'Pusher', 'Tokens'] },
  { id: 'hanu', name: 'Hanu', subtitle: 'the Trickster', special: '⚡', accent: '#CC3828', roles: ['Tactician', 'Sniper', 'Pusher'] },
  { id: 'ignatia', name: 'Ignatia', subtitle: 'the Mad', special: '🌀', accent: '#D03020', roles: ['Sniper', 'Damager', 'Tokens', 'Tactician', 'Pusher'] },
  { id: 'min', name: 'Min', subtitle: 'the Dragonmonk', accent: '#D05020', roles: ['Tokens', 'Disabler', 'Damager', 'Melee'] },
  { id: 'misa', name: 'Misa', subtitle: 'the Samurai', accent: '#A82840', roles: ['Tactician', 'Durable', 'Damager'] },
  { id: 'mortimer', name: 'Mortimer', subtitle: 'the Awakener', accent: '#C03878', roles: ['Melee', 'Tokens', 'Farming', 'Durable', 'Pusher'] },
  { id: 'mrak', name: 'Mrak', subtitle: 'the Rockshaper', accent: '#3A9858', roles: ['Melee', 'Tokens', 'Durable', 'Disabler', 'Tactician'] },
  { id: 'nebkher', name: 'NebKher', subtitle: 'the Harbinger', accent: '#30A898', roles: ['Disabler', 'Tokens', 'Sniper'] },
  { id: 'razzle', name: 'Razzle', subtitle: 'the Ringmaster', accent: '#C02840', roles: ['Tactician', 'Melee'] },
  { id: 'rowenna', name: 'Rowenna', subtitle: 'the Vanguard', accent: '#4A6880', roles: ['Melee', 'Durable', 'Healer', 'Farming', 'Pusher', 'Tactician'] },
  { id: 'sabina', name: 'Sabina', subtitle: 'the Commander', accent: '#B87830', roles: ['Tactician', 'Pusher'] },
  { id: 'silverarrow', name: 'Silverarrow', subtitle: 'the Pathfinder', accent: '#28A060', roles: ['Sniper', 'Damager', 'Disabler', 'Healer', 'Farming'] },
  { id: 'snorri', name: 'Snorri', subtitle: 'the Runescribe', accent: '#7050B8', roles: ['Sniper', 'Farming', 'Durable', 'Damager', 'Pusher', 'Healer'] },
  { id: 'swift', name: 'Swift', subtitle: 'the Sharpshooter', accent: '#88A030', roles: ['Sniper', 'Farming', 'Tactician'] },
  { id: 'takahide', name: 'Takahide', subtitle: 'the Warlord', accent: '#2898A8', roles: ['Durable', 'Sniper', 'Tactician', 'Damager', 'Farming'] },
  { id: 'tali', name: 'Tali', subtitle: 'the Spirit Caller', accent: '#40B0D0', roles: ['Damager', 'Pusher', 'Healer', 'Durable', 'Tokens'] },
  { id: 'tigerclaw', name: 'Tigerclaw', subtitle: 'the Cutpurse', accent: '#C03830', roles: ['Melee', 'Disabler', 'Farming'] },
  { id: 'trinkets', name: 'Trinkets', subtitle: 'the Scavenger', accent: '#3ABAB8', roles: ['Sniper', 'Damager', 'Pusher'] },
  { id: 'ursafar', name: 'Ursafar', subtitle: 'the Savage', accent: '#2878A8', roles: ['Durable', 'Pusher', 'Farming', 'Melee'] },
  { id: 'wasp', name: 'Wasp', subtitle: 'the Warmaiden', accent: '#9060C0', roles: ['Disabler', 'Tactician', 'Sniper'] },
  { id: 'whisper', name: 'Whisper', subtitle: 'the Outcast', accent: '#901830', roles: ['Damager', 'Durable', 'Tactician', 'Pusher'] },
  { id: 'widget', name: 'Widget & Pyro', subtitle: 'the Scavenger Duo', accent: '#28A890', roles: ['Tactician', 'Pusher', 'Damager'] },
  { id: 'wuk', name: 'Wuk', subtitle: 'the Grove Guardian', accent: '#C03028', roles: ['Tokens', 'Pusher', 'Durable', 'Sniper', 'Tactician', 'Healer'] },
  { id: 'xargatha', name: 'Xargatha', subtitle: 'the Changed', accent: '#38B048', roles: ['Tactician', 'Pusher', 'Disabler', 'Durable', 'Sniper'] },
];

GoA.UPCOMING_CHAMPIONS = [
  ['Cordelia', 'Cordelia.jpeg'],
  ['Desmond', 'Desmond.jpeg'],
  ['Isaac', 'Isaac.png'],
  ['Jet', 'Jet.jpeg'],
  ['Kendryck', 'Kendryck.jpeg'],
  ['Luthor', 'Luthor.jpeg'],
  ['Quinton', 'Quinton.jpeg'],
  ['Valkra', 'Valkra.jpeg'],
  ['Yin', 'Yin.png'],
  ['Zeth', 'Zeth.png']
].map(([name, portraitFile]) => ({
  name,
  icon: 'CharacterIcons/' + name + '.png',
  portrait: 'avatars_full/' + portraitFile
}));

// ── Character lookup functions ────────────────────────────────────────────
GoA.charData = function(id) {
  return GoA.CHARACTERS.find(c => c.id === id) || null;
};

GoA.charAvatarPath = function(id) {
  return 'avatars_full/' + (id === 'emmit' ? 'emmitt' : id) + '.webp';
};

// Mapping for icon filenames that differ from the default title-case of the character ID.
// Add entries here as new icons arrive with non-standard names.
GoA._iconNameMap = {
  garrus:      'Garus',
  emmit:       'Emmitt',
  nebkher:     'NebKher',
  silverarrow: 'SilverArrow',
  widget:      'Widget and pyro'
};

GoA.charIconPath = function(id) {
  if (!id) return 'CharacterIcons/_placeholder.svg';
  var name = GoA._iconNameMap[id] || (id.charAt(0).toUpperCase() + id.slice(1));
  return 'CharacterIcons/' + name + '.webp';
};

GoA.characterInGame = function(char) {
  return Object.values(GoA.state.players).some(p => p.character === char);
};

GoA.charLabel = function(char) {
  const c = GoA.charData(char);
  if (!c) return '';
  return (c.special ? c.special + ' ' : '') + c.name;
};
