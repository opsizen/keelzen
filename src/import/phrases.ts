// The words by which the rules of habits.ts know what a line says, in the languages of Keelzen: English, Norwegian, German, French, Spanish, Japanese, Chinese,
// Hindi and Vietnamese. A rule that needs a word has it here for all of them, or it is a rule for one language alone. Pure: it loads nothing.

/** "How to", "Guide to": what kind of a text it is, and not what it is about. In some languages it stands at the end of a title. */
const HOW_TO = [
  /^(?:how (?:to|do you|do i|can you)|(?:the |a )?(?:guide|tutorial|instructions?)(?: (?:to|for|on)|:)|slik|hvordan|(?:veiledning|guide)(?: (?:til|i)|:)|wie man|anleitung(?: (?:zum|zur|für)|:)?|comment|(?:guide|tutoriel)(?: (?:pour|de|du|des)|:)|cómo|(?:guía|tutorial)(?: (?:para|de)|:)|(?:hướng dẫn|chỉ dẫn|cách)(?: cách)?:?) |^(?:如何|怎么|怎样|怎麼|怎樣)/,
  /(?:(?:の|する)?(?:方法|やり方|仕方)|的?(?:方法|教程|指南)| (?:कैसे करें|का तरीका))$/,
];
export const topic = (title: string): string => HOW_TO.reduce((s, re) => s.replace(re, ''), title.toLowerCase().normalize('NFC').trim());
/** Articles and the like, which a title can have or not. */
export const EMPTY = new Set('the a an and of den det de et ei og av der das dem des ein eine einen einem einer und le la les l un une du d el los las una unos unas del y の を は が 的 和 का की के और một các những và của về'.split(' '));
/** "Not" and "without": a line that leaves them out says something else. */
export const DENIES = new Set('not no never without t none nothing ikke ingen aldri uten nicht kein keine keinen keinem keiner nie niemals ohne nichts pas non jamais sans rien aucun aucune nunca jamás sin nada ない な し 無 ず 不 没 沒 无 非 未 नहीं बिना मत không chưa đừng chẳng'.split(' '));
/** Speaks of the picture beside it: "Fig. 3", "Photo of the lake", "Illustration", and not "Photo tips". */
export const OF_PICTURE = new RegExp(`^(?:(?:illustra(?:tion|sjon|ción)|screenshot|skjermbilde|capture d['’]écran|captura de pantalla|示意[图圖]|(?:hình )?ảnh minh h(?:ọa|oạ)|hình minh h(?:ọa|oạ)|ảnh chụp)(?!\\p{L})|(?:fig\\.|figur[ea]?|abb\\.|abbildung|photo|picture|image|bilde?|foto|imagen|hình|ảnh)(?= ?[\\d:]| (?:of|from|av|fra|von|vom|aus|de|du|des|del)(?!\\p{L})| d['’])|(?:写真|画像|図|[图圖]片?|照片|चित्र|तस्वीर|फ़ोटो) ?(?=[\\d०-९:：]))`, 'iu');
/** Names the film below it: "Video", "Video guide", "Das Video zum Reifenwechsel", "動画で見る修理". Not "Enjoy the video" and not "Video by Robin". */
export const OF_FILM = new RegExp([
  `^(?:\\p{L}*v[ií]d[eé]o\\p{L}*|\\p{L}*film(?:en)?|clip|klipp)$`,
  `^(?:(?:the|das|der|le|la|el) )?(?:v[ií]d[eé]o(?:en)?|film(?:en)?|clip|klipp|phim)(?: clip)? (?:${[
    'tutorial|guide|instructions?|walkthrough|demo|demonstration|review|tour|of|about|showing|on how', 'om|til|veiledning|instruksjon|som viser', 'zu[mr]?|über|anleitung', 'tuto(?:riel)?|explicati(?:f|ve)|sur|du|des|de la|pour',
    'guía|explicativo|instructivo|sobre|del|de las?|de los|para', 'hướng dẫn|giới thiệu|minh h(?:ọa|oạ)|tham khảo|về|cách',
  ].join('|')})(?!\\p{L})`,
  `^(?:動画|ビデオ|映像)(?:$|で|による|ガイド|解説|マニュアル|チュートリアル)(?!.*(?:さい|す|ね|よ)$)|^(?:解説|参考|手順|説明|紹介)(?:動画|ビデオ|映像)$|の(?:動画|ビデオ|映像)$`,
  `^(?:视频|視頻|影片)(?:$|教[程学學]|指南|演示|示范|示範|[说說]明|[讲講]解|介[绍紹])|^(?:教[学學]|演示|[讲講]解|操作|示范|示範|介[绍紹]|[参參]考)(?:视频|視頻|影片)$`,
  `^(?:वीडियो|विडियो|फ़िल्म)(?:$| (?:गाइड|ट्यूटोरियल|निर्देश))|(?:^| )(?:का|की) (?:वीडियो|विडियो|फ़िल्म)$`,
].join('|'), 'iu');
/** Greets, thanks or says goodbye: "Dear friends", "Welcome to our shop", "Merci à tous". */
export const GREETS = new RegExp(`^(?:(?:${[
  'dear|hello|hi|hey|welcome|good (?:morning|afternoon|evening|day|night)|happy (?:new year|birthday|easter|holidays)|merry christmas|thanks?(?: you)?|(?:kind|best|warm) (?:regards|wishes)|see you|goodbye',
  'kjære|hei|hallo|heisann|velkommen|god (?:morgen|dag|kveld|natt|jul|påske|helg|sommer)|godt nytt år|gratulerer|(?:tusen |mange )?takk|(?:med )?vennlig hilsen|vi sees|ha det',
  '(?:meine )?liebe[nrs]?|sehr geehrter?|guten (?:morgen|tag|abend)|gute nacht|grüß (?:gott|euch|dich)|(?:herzlich )?willkommen|herzlichen glückwunsch|frohe (?:weihnachten|ostern)|frohes neues|(?:vielen |herzlichen )?danke?|(?:viele|liebe|herzliche) grüße|mit freundlichen grüßen|bis bald',
  '(?:mes )?ch(?:er|ère)s?|bonjour|bonsoir|salut|bienvenue|joyeux (?:noël|anniversaire)|joyeuses (?:fêtes|pâques)|bonne (?:année|nuit|journée|soirée)|merci|cordialement|à bientôt',
  '(?:mis )?(?:querid|estimad)[oa]s?|hola|buen[oa]s (?:días|tardes|noches)|bienvenid[oa]s?|feliz (?:navidad|año|cumpleaños)|felices fiestas|(?:muchas )?gracias|(?:un )?saludos?|hasta (?:pronto|luego)',
  'प्रिय|नमस्ते|नमस्कार|(?:आपका )?स्वागत|धन्यवाद|शुभ', '(?:xin )?chào|thân (?:gửi|chào|mến)|kính (?:gửi|chào)|(?:xin )?(?:cảm|cám) ơn|(?:xin )?chúc|hẹn gặp lại|tạm biệt|trân trọng',
].join('|')})(?![\\p{L}\\p{M}-])|こんにちは|こんばんは|おはよう|はじめまして|ようこそ|親愛なる|(?:皆|みな)(?:さん|様|さま)|ありがとう|いらっしゃいませ|おめでとう|あけまして|[亲親][爱愛]的|[你您]好|大家好|[早晚]上好|下午好|[欢歡]迎|尊敬的|各位|[谢謝]{2}|感[谢謝]|祝(?!日)|再[见見])`, 'iu');
/** [words, what does not stand before them]: "until then", "every now and then" and "ten minutes later" belong to what stands before. */
const JOINING: [string, string?][] = [
  ['so that|in order to'], ['and then', 'now'], ['then', 'and|now|by|until|till|since|only|just|even|back|more|less|better|rather|other|if'],
  ['og så|og deretter|slik at'], ['deretter', 'og|kort|straks|like'], ['for å', 'stedet|redd|klar|nødt'],
  ['und (?:dann|danach|anschließend)'], ['anschließend', 'und|direkt|gleich'], ['dann', 'und|erst|nur|bis|selbst|auch|immer'],
  ['et (?:puis|ensuite)|afin (?:de|que|d(?=[\'’]))|pour que'], ['puis|ensuite', 'et|peu'],
  ['y (?:luego|después(?! de))|para que|con el fin de'], ['luego', 'y|hasta|desde'],
  ['और फिर(?! (?:से|भी))|ताकि'], ['फिर(?! (?:से|भी))', 'और'],
  ['(?:và|rồi) sau đó|và rồi'], ['sau đó', 'và|rồi|ngay|giây|phút|giờ|ngày|tuần'], ['rồi(?= (?!sau đó|thì)\\p{Ll})', 'và|xong|được'], ['để(?! (?:lại|ý|nguyên|trống))', 'bạn|ta|mình|khách|hãy|nên|cần|(?<!bên )phải|thể|muốn|không|đừng|sẽ|thì|và|hoặc|cách|nút|chỗ|nơi|đủ'],
];
/** The places in a long step where it goes on with "and then", "so that" or "in order to". */
export const JOINS = new RegExp(`${JOINING.map(([words, not]) => `${not ? `(?<!(?<![\\p{L}\\p{M}])(?:${not}))` : ''}\\s(?=(?:${words})(?![\\p{L}\\p{M}]))`).join('|')}|(?<=.)(?=そして|それから|その後(?![ろの])|然[后後]|[随隨][后後]|(?<!紧)接着(?!剂)|以便)`, 'gu');
