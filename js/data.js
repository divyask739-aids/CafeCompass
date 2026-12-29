/* ============================================================
   CafeCompass — Static UI data (no fake cafe listings)
   Real cafe results come from OpenStreetMap via the API module.
   ============================================================ */
(function (global) {
  'use strict';

  const img = (id, w = 900) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=80`;

  const VIBES = [
    {
      name: 'Quiet & peaceful',
      subtitle: 'Soft voices & slow mornings',
      image: 'photo-1445116572660-236099ec97a0',
      accent: 'For reading, reflection and a single unhurried cup.'
    },
    {
      name: 'Aesthetic & cozy',
      subtitle: 'Warm light & beautiful corners',
      image: 'photo-1554118811-1e0d58224f24',
      accent: 'Textured interiors, natural light and a little magic.'
    },
    {
      name: 'Study-friendly',
      subtitle: 'Focus, outlets, long stays',
      image: 'photo-1504639725590-34d0984388bd',
      accent: 'Built for deep work and second refills.'
    },
    {
      name: 'Work-friendly',
      subtitle: 'Steady Wi-Fi & table space',
      image: 'photo-1521017432531-fbd92d768814',
      accent: 'Meetings, laptops and dependable connectivity.'
    },
    {
      name: 'Social & lively',
      subtitle: 'Buzz, brunch, conversation',
      image: 'photo-1514933651103-005eec06c04b',
      accent: 'The room hums, the pastries move fast.'
    }
  ];

  // No fake cafe listings. Real cafes are loaded from OpenStreetMap.
  const CAFES = [];

  // Sample testimonials (UI content, clearly labeled in the interface).
  const REVIEWS = [
    {
      quote: 'CafeCompass gets what most lists miss — it understands the difference between a cafe for a book and a cafe for a deadline. Finding a corner that fits the mood makes all the difference.',
      name: 'Amara L.', role: 'Architect & regular reader',
      avatar: 'photo-1494790108377-be9c29b29330',
      image: 'photo-1501339847302-ac426a4a7cbb'
    },
    {
      quote: 'The Study Mode filter is exactly the kind of thing I needed. When the details are clear, I can pick a place and actually settle in.',
      name: 'Devon R.', role: 'Graduate student',
      avatar: 'photo-1500648767791-00dcc994a43e',
      image: 'photo-1504639725590-34d0984388bd'
    },
    {
      quote: 'I love discovering small places nearby that I would have walked straight past. A good map and honest details are all it takes.',
      name: 'Sofia M.', role: 'Photographer',
      avatar: 'photo-1534528741775-53994a69daeb',
      image: 'photo-1521017432531-fbd92d768814'
    },
    {
      quote: 'The passport turned coffee into a little ritual of its own. Saving favourites and comparing spots before meeting a friend is genuinely delightful.',
      name: 'Noah K.', role: 'Designer & coffee obsessive',
      avatar: 'photo-1506794778202-cad84cf45f1d',
      image: 'photo-1554118811-1e0d58224f24'
    }
  ];

  // Verified major Indian city coordinates (OpenStreetMap / Nominatim).
  // Used only as discovery starting points; all cafe results come from Overpass.
  // Ordered by geographic spread so the India-wide view stays readable.
  const INDIA_CITIES = [
    { name: 'Delhi', lat: 28.6665, lng: 77.2170 },
    { name: 'Mumbai', lat: 19.0550, lng: 72.8692 },
    { name: 'Chennai', lat: 13.0801, lng: 80.2808 },
    { name: 'Kolkata', lat: 22.5726, lng: 88.3639 },
    { name: 'Bengaluru', lat: 12.9768, lng: 77.5901 },
    { name: 'Ahmedabad', lat: 23.0215, lng: 72.5801 },
    { name: 'Hyderabad', lat: 17.3606, lng: 78.4741 },
    { name: 'Jaipur', lat: 26.9155, lng: 75.8190 },
    { name: 'Pune', lat: 18.5214, lng: 73.8545 },
    { name: 'Lucknow', lat: 26.8381, lng: 80.9346 },
    { name: 'Coimbatore', lat: 11.0018, lng: 76.9628 },
    { name: 'Kochi', lat: 9.9679, lng: 76.2444 }
  ];

  global.CafeData = { img, VIBES, CAFES, REVIEWS, INDIA_CITIES };
})(window);
