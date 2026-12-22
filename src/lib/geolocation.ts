export function geolocationErrorMessage(error:Pick<GeolocationPositionError,'code'>):string{
  switch(error.code){
    case 1:return 'Location access was denied. Allow location for this site in your browser and try again.';
    case 2:return 'Your location is unavailable. Check your device location services and try again.';
    case 3:return 'Location request timed out. Allow location if prompted, then try again.';
    default:return 'Could not determine your location. Please try again.';
  }
}
