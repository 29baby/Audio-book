export interface PopularSongRecord {
  id: string;
  title: string;
  artist: string;
  genre: "Popular Songs";
  streamUrl: string;
  sourceUrl?: string;
  youtubeId?: string;
  artworkUrl: string | null;
  duration: number;
  playCount?: number;
}

/**
 * Curated "Popular Songs" playlist:
 * - 6 kept tracks from the previous Audius trending list (#35, #2, #5, #26, #28, #29)
 * - 60 verified, embeddable full-length YouTube tracks (no API key required):
 *   12 Wendy Kokkelkoren, 18 Tyler, The Creator, and 6 each from Lil Yachty,
 *   Jay-Z, Frank Ocean, NBA YoungBoy, and Denzel Curry.
 */
export const POPULAR_SONGS_DATA: PopularSongRecord[] = [
  {
    "id": "pop-audius-rG179",
    "title": "Eminem - Lose Yourself (San Holo Remix)",
    "artist": "San Holo",
    "genre": "Popular Songs",
    "streamUrl": "/api/music/stream/pop-audius-rG179",
    "sourceUrl": "https://api.audius.co/v1/tracks/rG179/stream",
    "artworkUrl": "https://v.monophonic.digital/content/QmcpF1MNSxSKVj7MWBjiY59ynGbZkcixCvAmKEk9vY9iFi/480x480.jpg",
    "duration": 241,
    "playCount": 74020
  },
  {
    "id": "pop-audius-y8NWZ",
    "title": "More Than Enough",
    "artist": "Alina Baraz",
    "genre": "Popular Songs",
    "streamUrl": "/api/music/stream/pop-audius-y8NWZ",
    "sourceUrl": "https://api.audius.co/v1/tracks/y8NWZ/stream",
    "artworkUrl": "https://val003.open-audio-validator.com/content/QmNNVSgeCdbkF1cqaYVz4wDYFwRXgMUJx5TDBu8613xvPz/480x480.jpg",
    "duration": 152,
    "playCount": 864439
  },
  {
    "id": "pop-audius-n0404",
    "title": "Navajo",
    "artist": "Masego",
    "genre": "Popular Songs",
    "streamUrl": "/api/music/stream/pop-audius-n0404",
    "sourceUrl": "https://api.audius.co/v1/tracks/n0404/stream",
    "artworkUrl": "https://audius-content-7.figment.io/content/QmfLS1cwGAYxZF6LmzyRqtZFLxwWQkRD7xUEADDb8bDLCV/480x480.jpg",
    "duration": 194,
    "playCount": 345553
  },
  {
    "id": "pop-audius-aa4Y87Q",
    "title": "Soulja Boy - Battlefield",
    "artist": "Soulja Boy (Big Draco)",
    "genre": "Popular Songs",
    "streamUrl": "/api/music/stream/pop-audius-aa4Y87Q",
    "sourceUrl": "https://api.audius.co/v1/tracks/aa4Y87Q/stream",
    "artworkUrl": "https://audius-content-9.figment.io/content/QmeLGKQYLgHRv8mtrXispzHo1BJouJdeA6GHJ2UoVTtWp2/480x480.jpg",
    "duration": 108,
    "playCount": 80935
  },
  {
    "id": "pop-audius-y5b4r",
    "title": "STAY WITH MY TRAGEDIES (Kid Laroi x Panic! at the Disco)",
    "artist": "noodles",
    "genre": "Popular Songs",
    "streamUrl": "/api/music/stream/pop-audius-y5b4r",
    "sourceUrl": "https://api.audius.co/v1/tracks/y5b4r/stream",
    "artworkUrl": "https://audius-creator-5.theblueprint.xyz/content/QmSnD8GRphiCYgWpvkiXjXLdRqegeeNMDH9kugUg6v9iJ8/480x480.jpg",
    "duration": 137,
    "playCount": 80651
  },
  {
    "id": "pop-audius-50XBEJ6",
    "title": "Show My Love (Radio Edit)",
    "artist": "JADED",
    "genre": "Popular Songs",
    "streamUrl": "/api/music/stream/pop-audius-50XBEJ6",
    "sourceUrl": "https://api.audius.co/v1/tracks/50XBEJ6/stream",
    "artworkUrl": "https://v.monophonic.digital/content/Qme7sjiZLhC5kBZtgxLPtVxQBWTvocbL38HN2HjeCT3sUL/480x480.jpg",
    "duration": 164,
    "playCount": 79579
  },
  {
    "id": "pop-yt-D9txypl-1cM",
    "title": "Opera Songs",
    "artist": "Wendy Kokkelkoren",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=D9txypl-1cM",
    "youtubeId": "D9txypl-1cM",
    "artworkUrl": "https://img.youtube.com/vi/D9txypl-1cM/hqdefault.jpg",
    "duration": 0
  },
  {
    "id": "pop-yt-kpSYEecjONo",
    "title": "TOP 10 | Spectaculair Worldwide Vocals",
    "artist": "Wendy Kokkelkoren",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=kpSYEecjONo",
    "youtubeId": "kpSYEecjONo",
    "artworkUrl": "https://img.youtube.com/vi/kpSYEecjONo/hqdefault.jpg",
    "duration": 2438
  },
  {
    "id": "pop-yt-mEqe8WgxPAk",
    "title": "TOP 10: Best of Ballads",
    "artist": "Wendy Kokkelkoren",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=mEqe8WgxPAk",
    "youtubeId": "mEqe8WgxPAk",
    "artworkUrl": "https://img.youtube.com/vi/mEqe8WgxPAk/hqdefault.jpg",
    "duration": 2695
  },
  {
    "id": "pop-yt-zheJrY37pG8",
    "title": "TOP 10: Goosebump Songs That Make You Cry",
    "artist": "Wendy Kokkelkoren",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=zheJrY37pG8",
    "youtubeId": "zheJrY37pG8",
    "artworkUrl": "https://img.youtube.com/vi/zheJrY37pG8/hqdefault.jpg",
    "duration": 2634
  },
  {
    "id": "pop-yt-772u85UrwCU",
    "title": "TOP 10: Best of Classical Music",
    "artist": "Wendy Kokkelkoren",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=772u85UrwCU",
    "youtubeId": "772u85UrwCU",
    "artworkUrl": "https://img.youtube.com/vi/772u85UrwCU/hqdefault.jpg",
    "duration": 2558
  },
  {
    "id": "pop-yt-a45qzwt6_QA",
    "title": "TOP 10 | Most Powerful Duets of All Time",
    "artist": "Wendy Kokkelkoren",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=a45qzwt6_QA",
    "youtubeId": "a45qzwt6_QA",
    "artworkUrl": "https://img.youtube.com/vi/a45qzwt6_QA/hqdefault.jpg",
    "duration": 1020
  },
  {
    "id": "pop-yt-tvlOwwg4ZU0",
    "title": "TOP 10: ITALIAN SONGS That Will Make You FALL IN LOVE with ITALY",
    "artist": "Wendy Kokkelkoren",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=tvlOwwg4ZU0",
    "youtubeId": "tvlOwwg4ZU0",
    "artworkUrl": "https://img.youtube.com/vi/tvlOwwg4ZU0/hqdefault.jpg",
    "duration": 1231
  },
  {
    "id": "pop-yt-BmE1Jn1euQQ",
    "title": "TOP 10: Most Beautiful Love Songs Ever Written",
    "artist": "Wendy Kokkelkoren",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=BmE1Jn1euQQ",
    "youtubeId": "BmE1Jn1euQQ",
    "artworkUrl": "https://img.youtube.com/vi/BmE1Jn1euQQ/hqdefault.jpg",
    "duration": 2495
  },
  {
    "id": "pop-yt-vhnCzP5-c0E",
    "title": "TOP 10 | BEST Movie SOUNDTRACKS Of All Time | DISNEY",
    "artist": "Wendy Kokkelkoren",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=vhnCzP5-c0E",
    "youtubeId": "vhnCzP5-c0E",
    "artworkUrl": "https://img.youtube.com/vi/vhnCzP5-c0E/hqdefault.jpg",
    "duration": 2479
  },
  {
    "id": "pop-yt-MXIYW_45fy4",
    "title": "TOP 5: Soundtrack Songs",
    "artist": "Wendy Kokkelkoren",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=MXIYW_45fy4",
    "youtubeId": "MXIYW_45fy4",
    "artworkUrl": "https://img.youtube.com/vi/MXIYW_45fy4/hqdefault.jpg",
    "duration": 1321
  },
  {
    "id": "pop-yt-AxZQpwuQKWQ",
    "title": "Hits of the 60's, 70's and 80's",
    "artist": "Wendy Kokkelkoren",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=AxZQpwuQKWQ",
    "youtubeId": "AxZQpwuQKWQ",
    "artworkUrl": "https://img.youtube.com/vi/AxZQpwuQKWQ/hqdefault.jpg",
    "duration": 1301
  },
  {
    "id": "pop-yt-Hy6fBUK0sXg",
    "title": "The MOST EMOTIONAL BALLADS of ALL TIME (TISSUES NEEDED)!",
    "artist": "Wendy Kokkelkoren",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=Hy6fBUK0sXg",
    "youtubeId": "Hy6fBUK0sXg",
    "artworkUrl": "https://img.youtube.com/vi/Hy6fBUK0sXg/hqdefault.jpg",
    "duration": 1083
  },
  {
    "id": "pop-yt-HmAsUQEFYGI",
    "title": "EARFQUAKE",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=HmAsUQEFYGI",
    "youtubeId": "HmAsUQEFYGI",
    "artworkUrl": "https://img.youtube.com/vi/HmAsUQEFYGI/hqdefault.jpg",
    "duration": 267
  },
  {
    "id": "pop-yt-TGgcC5xg9YI",
    "title": "See You Again (feat. Kali Uchis)",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=TGgcC5xg9YI",
    "youtubeId": "TGgcC5xg9YI",
    "artworkUrl": "https://img.youtube.com/vi/TGgcC5xg9YI/hqdefault.jpg",
    "duration": 203
  },
  {
    "id": "pop-yt-IJilkMPqvs0",
    "title": "NEW MAGIC WAND",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=IJilkMPqvs0",
    "youtubeId": "IJilkMPqvs0",
    "artworkUrl": "https://img.youtube.com/vi/IJilkMPqvs0/hqdefault.jpg",
    "duration": 284
  },
  {
    "id": "pop-yt-NJea386275c",
    "title": "WUSYANAME",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=NJea386275c",
    "youtubeId": "NJea386275c",
    "artworkUrl": "https://img.youtube.com/vi/NJea386275c/hqdefault.jpg",
    "duration": 121
  },
  {
    "id": "pop-yt-ZKjIHQxG_3Q",
    "title": "SWEET / I THOUGHT YOU WANTED TO DANCE",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=ZKjIHQxG_3Q",
    "youtubeId": "ZKjIHQxG_3Q",
    "artworkUrl": "https://img.youtube.com/vi/ZKjIHQxG_3Q/hqdefault.jpg",
    "duration": 589
  },
  {
    "id": "pop-yt-D5H1vkH8ytg",
    "title": "ARE WE STILL FRIENDS?",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=D5H1vkH8ytg",
    "youtubeId": "D5H1vkH8ytg",
    "artworkUrl": "https://img.youtube.com/vi/D5H1vkH8ytg/hqdefault.jpg",
    "duration": 266
  },
  {
    "id": "pop-yt-juON1q58tWE",
    "title": "I THINK",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=juON1q58tWE",
    "youtubeId": "juON1q58tWE",
    "artworkUrl": "https://img.youtube.com/vi/juON1q58tWE/hqdefault.jpg",
    "duration": 213
  },
  {
    "id": "pop-yt-6QnZGdS6FB0",
    "title": "GONE, GONE / THANK YOU",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=6QnZGdS6FB0",
    "youtubeId": "6QnZGdS6FB0",
    "artworkUrl": "https://img.youtube.com/vi/6QnZGdS6FB0/hqdefault.jpg",
    "duration": 376
  },
  {
    "id": "pop-yt-khMb3k-Wwvg",
    "title": "911 / Mr. Lonely",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=khMb3k-Wwvg",
    "youtubeId": "khMb3k-Wwvg",
    "artworkUrl": "https://img.youtube.com/vi/khMb3k-Wwvg/hqdefault.jpg",
    "duration": 256
  },
  {
    "id": "pop-yt-M0qiZHV4E3U",
    "title": "Who Dat Boy",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=M0qiZHV4E3U",
    "youtubeId": "M0qiZHV4E3U",
    "artworkUrl": "https://img.youtube.com/vi/M0qiZHV4E3U/hqdefault.jpg",
    "duration": 174
  },
  {
    "id": "pop-yt-jxlBOBOZHqI",
    "title": "Boredom",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=jxlBOBOZHqI",
    "youtubeId": "jxlBOBOZHqI",
    "artworkUrl": "https://img.youtube.com/vi/jxlBOBOZHqI/hqdefault.jpg",
    "duration": 323
  },
  {
    "id": "pop-yt-cFlWi3Qe2MU",
    "title": "Yonkers",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=cFlWi3Qe2MU",
    "youtubeId": "cFlWi3Qe2MU",
    "artworkUrl": "https://img.youtube.com/vi/cFlWi3Qe2MU/hqdefault.jpg",
    "duration": 186
  },
  {
    "id": "pop-yt-QIuIdZ_L4iY",
    "title": "IFHY",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=QIuIdZ_L4iY",
    "youtubeId": "QIuIdZ_L4iY",
    "artworkUrl": "https://img.youtube.com/vi/QIuIdZ_L4iY/hqdefault.jpg",
    "duration": 231
  },
  {
    "id": "pop-yt-drzrTozPMKQ",
    "title": "She (feat. Frank Ocean)",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=drzrTozPMKQ",
    "youtubeId": "drzrTozPMKQ",
    "artworkUrl": "https://img.youtube.com/vi/drzrTozPMKQ/hqdefault.jpg",
    "duration": 295
  },
  {
    "id": "pop-yt-LSIOcCcEVaE",
    "title": "SORRY NOT SORRY",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=LSIOcCcEVaE",
    "youtubeId": "LSIOcCcEVaE",
    "artworkUrl": "https://img.youtube.com/vi/LSIOcCcEVaE/hqdefault.jpg",
    "duration": 203
  },
  {
    "id": "pop-yt-2TVXi_9Bvlg",
    "title": "DOGTOOTH",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=2TVXi_9Bvlg",
    "youtubeId": "2TVXi_9Bvlg",
    "artworkUrl": "https://img.youtube.com/vi/2TVXi_9Bvlg/hqdefault.jpg",
    "duration": 177
  },
  {
    "id": "pop-yt-Z0CQf3JDKAY",
    "title": "Like Him",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=Z0CQf3JDKAY",
    "youtubeId": "Z0CQf3JDKAY",
    "artworkUrl": "https://img.youtube.com/vi/Z0CQf3JDKAY/hqdefault.jpg",
    "duration": 280
  },
  {
    "id": "pop-yt-UinKqWXD9A4",
    "title": "Sticky",
    "artist": "Tyler, The Creator",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=UinKqWXD9A4",
    "youtubeId": "UinKqWXD9A4",
    "artworkUrl": "https://img.youtube.com/vi/UinKqWXD9A4/hqdefault.jpg",
    "duration": 256
  },
  {
    "id": "pop-yt-h1WRpCsR2EE",
    "title": "One Night",
    "artist": "Lil Yachty",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=h1WRpCsR2EE",
    "youtubeId": "h1WRpCsR2EE",
    "artworkUrl": "https://img.youtube.com/vi/h1WRpCsR2EE/hqdefault.jpg",
    "duration": 256
  },
  {
    "id": "pop-yt-251cxou3yR4",
    "title": "Minnesota",
    "artist": "Lil Yachty",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=251cxou3yR4",
    "youtubeId": "251cxou3yR4",
    "artworkUrl": "https://img.youtube.com/vi/251cxou3yR4/hqdefault.jpg",
    "duration": 256
  },
  {
    "id": "pop-yt-K44j-sb1SRY",
    "title": "Broccoli (feat. DRAM)",
    "artist": "Lil Yachty",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=K44j-sb1SRY",
    "youtubeId": "K44j-sb1SRY",
    "artworkUrl": "https://img.youtube.com/vi/K44j-sb1SRY/hqdefault.jpg",
    "duration": 231
  },
  {
    "id": "pop-yt-hacKdarHQto",
    "title": "Poland",
    "artist": "Lil Yachty",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=hacKdarHQto",
    "youtubeId": "hacKdarHQto",
    "artworkUrl": "https://img.youtube.com/vi/hacKdarHQto/hqdefault.jpg",
    "duration": 84
  },
  {
    "id": "pop-yt--iLMxZ0fJ2Y",
    "title": "Strike (Holster)",
    "artist": "Lil Yachty",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=-iLMxZ0fJ2Y",
    "youtubeId": "-iLMxZ0fJ2Y",
    "artworkUrl": "https://img.youtube.com/vi/-iLMxZ0fJ2Y/hqdefault.jpg",
    "duration": 149
  },
  {
    "id": "pop-yt-J8l2kS4U8EE",
    "title": "the BLACK seminole.",
    "artist": "Lil Yachty",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=J8l2kS4U8EE",
    "youtubeId": "J8l2kS4U8EE",
    "artworkUrl": "https://img.youtube.com/vi/J8l2kS4U8EE/hqdefault.jpg",
    "duration": 412
  },
  {
    "id": "pop-yt-haLoHOLpjLc",
    "title": "Empire State of Mind (feat. Alicia Keys)",
    "artist": "Jay-Z",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=haLoHOLpjLc",
    "youtubeId": "haLoHOLpjLc",
    "artworkUrl": "https://img.youtube.com/vi/haLoHOLpjLc/hqdefault.jpg",
    "duration": 287
  },
  {
    "id": "pop-yt-62Kr7SyZpcQ",
    "title": "Run This Town",
    "artist": "Jay-Z",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=62Kr7SyZpcQ",
    "youtubeId": "62Kr7SyZpcQ",
    "artworkUrl": "https://img.youtube.com/vi/62Kr7SyZpcQ/hqdefault.jpg",
    "duration": 315
  },
  {
    "id": "pop-yt-6dVdd3RsbSE",
    "title": "99 Problems",
    "artist": "Jay-Z",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=6dVdd3RsbSE",
    "youtubeId": "6dVdd3RsbSE",
    "artworkUrl": "https://img.youtube.com/vi/6dVdd3RsbSE/hqdefault.jpg",
    "duration": 257
  },
  {
    "id": "pop-yt-horZ0sZwwYQ",
    "title": "Izzo (H.O.V.A.)",
    "artist": "Jay-Z",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=horZ0sZwwYQ",
    "youtubeId": "horZ0sZwwYQ",
    "artworkUrl": "https://img.youtube.com/vi/horZ0sZwwYQ/hqdefault.jpg",
    "duration": 246
  },
  {
    "id": "pop-yt-qaC7yVnR7xs",
    "title": "Dirt Off Your Shoulder",
    "artist": "Jay-Z",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=qaC7yVnR7xs",
    "youtubeId": "qaC7yVnR7xs",
    "artworkUrl": "https://img.youtube.com/vi/qaC7yVnR7xs/hqdefault.jpg",
    "duration": 211
  },
  {
    "id": "pop-yt-zpw6-wFNhvo",
    "title": "The Story of O.J.",
    "artist": "Jay-Z",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=zpw6-wFNhvo",
    "youtubeId": "zpw6-wFNhvo",
    "artworkUrl": "https://img.youtube.com/vi/zpw6-wFNhvo/hqdefault.jpg",
    "duration": 255
  },
  {
    "id": "pop-yt-pzVRDbJFkdk",
    "title": "Thinkin Bout You",
    "artist": "Frank Ocean",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=pzVRDbJFkdk",
    "youtubeId": "pzVRDbJFkdk",
    "artworkUrl": "https://img.youtube.com/vi/pzVRDbJFkdk/hqdefault.jpg",
    "duration": 240
  },
  {
    "id": "pop-yt-mXAiTLXxi44",
    "title": "Lost",
    "artist": "Frank Ocean",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=mXAiTLXxi44",
    "youtubeId": "mXAiTLXxi44",
    "artworkUrl": "https://img.youtube.com/vi/mXAiTLXxi44/hqdefault.jpg",
    "duration": 177
  },
  {
    "id": "pop-yt-3DYo_Xizdp0",
    "title": "Pink + White",
    "artist": "Frank Ocean",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=3DYo_Xizdp0",
    "youtubeId": "3DYo_Xizdp0",
    "artworkUrl": "https://img.youtube.com/vi/3DYo_Xizdp0/hqdefault.jpg",
    "duration": 196
  },
  {
    "id": "pop-yt-vlaQu_rmIQo",
    "title": "Nights",
    "artist": "Frank Ocean",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=vlaQu_rmIQo",
    "youtubeId": "vlaQu_rmIQo",
    "artworkUrl": "https://img.youtube.com/vi/vlaQu_rmIQo/hqdefault.jpg",
    "duration": 308
  },
  {
    "id": "pop-yt-MAJPYBN7LRU",
    "title": "Ivy",
    "artist": "Frank Ocean",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=MAJPYBN7LRU",
    "youtubeId": "MAJPYBN7LRU",
    "artworkUrl": "https://img.youtube.com/vi/MAJPYBN7LRU/hqdefault.jpg",
    "duration": 249
  },
  {
    "id": "pop-yt-l_8sYrH3lb0",
    "title": "Chanel",
    "artist": "Frank Ocean",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=l_8sYrH3lb0",
    "youtubeId": "l_8sYrH3lb0",
    "artworkUrl": "https://img.youtube.com/vi/l_8sYrH3lb0/hqdefault.jpg",
    "duration": 211
  },
  {
    "id": "pop-yt-SjVqZ6c35S0",
    "title": "Make No Sense",
    "artist": "NBA YoungBoy",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=SjVqZ6c35S0",
    "youtubeId": "SjVqZ6c35S0",
    "artworkUrl": "https://img.youtube.com/vi/SjVqZ6c35S0/hqdefault.jpg",
    "duration": 150
  },
  {
    "id": "pop-yt-38w2KXsPMRY",
    "title": "Lonely Child",
    "artist": "NBA YoungBoy",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=38w2KXsPMRY",
    "youtubeId": "38w2KXsPMRY",
    "artworkUrl": "https://img.youtube.com/vi/38w2KXsPMRY/hqdefault.jpg",
    "duration": 221
  },
  {
    "id": "pop-yt-0C80BSgjb8M",
    "title": "Kacey Talk",
    "artist": "NBA YoungBoy",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=0C80BSgjb8M",
    "youtubeId": "0C80BSgjb8M",
    "artworkUrl": "https://img.youtube.com/vi/0C80BSgjb8M/hqdefault.jpg",
    "duration": 152
  },
  {
    "id": "pop-yt-jWu_GqHxmWQ",
    "title": "Valuable Pain",
    "artist": "NBA YoungBoy",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=jWu_GqHxmWQ",
    "youtubeId": "jWu_GqHxmWQ",
    "artworkUrl": "https://img.youtube.com/vi/jWu_GqHxmWQ/hqdefault.jpg",
    "duration": 175
  },
  {
    "id": "pop-yt-yK8HfzDlOD4",
    "title": "Ultimate",
    "artist": "Denzel Curry",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=yK8HfzDlOD4",
    "youtubeId": "yK8HfzDlOD4",
    "artworkUrl": "https://img.youtube.com/vi/yK8HfzDlOD4/hqdefault.jpg",
    "duration": 207
  },
  {
    "id": "pop-yt-tKAv7eOK2dg",
    "title": "CLOUT COBAIN | CLOUT CO13A1N",
    "artist": "Denzel Curry",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=tKAv7eOK2dg",
    "youtubeId": "tKAv7eOK2dg",
    "artworkUrl": "https://img.youtube.com/vi/tKAv7eOK2dg/hqdefault.jpg",
    "duration": 260
  },
  {
    "id": "pop-yt-fOO1mWLGhh8",
    "title": "Walkin",
    "artist": "Denzel Curry",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=fOO1mWLGhh8",
    "youtubeId": "fOO1mWLGhh8",
    "artworkUrl": "https://img.youtube.com/vi/fOO1mWLGhh8/hqdefault.jpg",
    "duration": 291
  },
  {
    "id": "pop-yt-74hZN9i2eEA",
    "title": "Outside Today",
    "artist": "NBA YoungBoy",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=74hZN9i2eEA",
    "youtubeId": "74hZN9i2eEA",
    "artworkUrl": "https://img.youtube.com/vi/74hZN9i2eEA/hqdefault.jpg",
    "duration": 149
  },
  {
    "id": "pop-yt-g2_cZahMcfg",
    "title": "Genie",
    "artist": "NBA YoungBoy",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=g2_cZahMcfg",
    "youtubeId": "g2_cZahMcfg",
    "artworkUrl": "https://img.youtube.com/vi/g2_cZahMcfg/hqdefault.jpg",
    "duration": 212
  },
  {
    "id": "pop-yt-3WHm6tfvKlk",
    "title": "RICKY",
    "artist": "Denzel Curry",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=3WHm6tfvKlk",
    "youtubeId": "3WHm6tfvKlk",
    "artworkUrl": "https://img.youtube.com/vi/3WHm6tfvKlk/hqdefault.jpg",
    "duration": 152
  },
  {
    "id": "pop-yt--fL6hd9rc1Y",
    "title": "SUMO | ZUMO",
    "artist": "Denzel Curry",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=-fL6hd9rc1Y",
    "youtubeId": "-fL6hd9rc1Y",
    "artworkUrl": "https://img.youtube.com/vi/-fL6hd9rc1Y/hqdefault.jpg",
    "duration": 226
  },
  {
    "id": "pop-yt-pRsYeKS6KtU",
    "title": "DIET_",
    "artist": "Denzel Curry",
    "genre": "Popular Songs",
    "streamUrl": "https://www.youtube.com/watch?v=pRsYeKS6KtU",
    "youtubeId": "pRsYeKS6KtU",
    "artworkUrl": "https://img.youtube.com/vi/pRsYeKS6KtU/hqdefault.jpg",
    "duration": 149
  }
];
