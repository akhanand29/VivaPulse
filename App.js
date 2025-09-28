import React, { useState, useEffect, useRef } from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import {
  StyleSheet,
  Text,
  View,
  ScrollView,
  TouchableOpacity,
  Alert,
  Dimensions,
  StatusBar,
  AppState,
  Platform,
  Animated,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { LineChart } from 'react-native-chart-kit';
import { Ionicons } from '@expo/vector-icons';
import { Accelerometer, Pedometer } from 'expo-sensors';
import * as Notifications from 'expo-notifications';
import * as Location from 'expo-location';
import * as Calendar from 'expo-calendar'; // Commented out if package not available

const { width: screenWidth, height: screenHeight } = Dimensions.get('window');
const Tab = createBottomTabNavigator();

// Auto-tracking service (UNCHANGED)
class AutoTracker {// ADD THIS METHOD
setupDailyReset() {
  // Check for day change every hour
  setInterval(() => {
    this.resetDailyTracking();
  }, 60 * 60 * 1000); // Every hour
}
  constructor() {
    this.stepCount = 0;
    this.screenTimeStart = Date.now();
    this.screenTimeToday = 0;
    this.activityLevel = 0;
    this.calendarEvents = 0;
    this.isTracking = false;
    this.accelerometerData = [];
      // ADD THESE MISSING ARRAY INITIALIZATIONS:
  this.screenSessions = [];     // ✅ Add this
  this.movementHistory = [];    // ✅ Add this  
  this.sleepIndicators = [];    // ✅ Add this
  this.chargingEvents = [];     // ✅ Add this
  this.motionHistory = [];      // ✅ Add this
  this.sleepPatterns = [];      // ✅ Add this
  this.historicalSteps = [];    // ✅ Add this
  }
calculateTrends() {
  const trends = {};
  
  // Get historical data for comparison
  const yesterday = this.getYesterdayData();
  const weeklyAverage = this.getWeeklyAverage();
  
  if (yesterday && weeklyAverage) {
    // Steps trend
    const stepsChange = ((this.stepCount - yesterday.steps) / yesterday.steps) * 100;
    trends.steps = {
      percentage: Math.round(stepsChange),
      direction: stepsChange > 0 ? 'up' : 'down',
      significant: Math.abs(stepsChange) > 10 // Only show if >10% change
    };
    
    // Activity trend  
    const activityChange = ((this.activityLevel - yesterday.activity) / yesterday.activity) * 100;
    trends.activity = {
      percentage: Math.round(activityChange),
      direction: activityChange > 0 ? 'up' : 'down', 
      significant: Math.abs(activityChange) > 15
    };
    
    // Sleep trend
    const sleepChange = ((this.estimatedSleepHours - yesterday.sleep) / yesterday.sleep) * 100;
    trends.sleep = {
      percentage: Math.round(sleepChange),
      direction: sleepChange > 0 ? 'up' : 'down',
      significant: Math.abs(sleepChange) > 10
    };
    
    // Screen time trend (negative is good)
    const screenChange = ((this.screenTimeToday/60 - yesterday.screenTime) / yesterday.screenTime) * 100;
    trends.screenTime = {
      percentage: Math.round(Math.abs(screenChange)),
      direction: screenChange > 0 ? 'up' : 'down',
      significant: Math.abs(screenChange) > 20,
      inverted: true // Lower screen time is better
    };
  }
  
  return trends;
}
async getYesterdayData() {
  const historicalData = await getData('historicalData') || [];
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const yesterdayString = yesterday.toDateString();
  
  return historicalData.find(data => data.date === yesterdayString);
}

async getWeeklyAverage() {
  const historicalData = await getData('historicalData') || [];
  if (historicalData.length < 3) return null;
  
  const recent = historicalData.slice(-7); // Last 7 days
  return {
    steps: recent.reduce((sum, day) => sum + day.steps, 0) / recent.length,
    activity: recent.reduce((sum, day) => sum + day.activityLevel, 0) / recent.length,
    sleep: recent.reduce((sum, day) => sum + day.estimatedSleep, 0) / recent.length,
    screenTime: recent.reduce((sum, day) => sum + day.screenTime, 0) / recent.length,
  };
}

async initialize() {
  await this.requestPermissions();
  this.startStepTracking();
  this.startAdvancedScreenTimeTracking(); // Use new method
  this.startActivityTracking();
  this.startRealCalendarTracking(); // Use new method
  this.startAdvancedSleepTracking(); // Use new method
  this.resetDailyTracking();
  this.setupDailyReset();
  this.isTracking = true;
}

  async requestPermissions() {
    await Notifications.requestPermissionsAsync();
    await Location.requestForegroundPermissionsAsync();
    if (Platform.OS !== 'web') {
      // await Calendar.requestCalendarPermissionsAsync();
    }
  }

  async startStepTracking() {
    const isAvailable = await Pedometer.isAvailableAsync();
    if (isAvailable) {
      const end = new Date();
      const start = new Date();
      start.setHours(0, 0, 0, 0);
      
      try {
        const result = await Pedometer.getStepCountAsync(start, end);
        this.stepCount = result.steps || 0;
      } catch (error) {
        console.log('Pedometer error:', error);
      }

      Pedometer.watchStepCount(result => {
        this.stepCount = result.steps;
        this.calculateActivityLevel();
      });
    }
  }
startAdvancedScreenTimeTracking() {
  let sessionStart = Date.now();
  this.lastActiveTime = null;
  this.firstActiveTimeToday = null;
  this.sleepIndicators = [];
  
  const handleAppStateChange = (nextAppState) => {
    const now = Date.now();
    const currentHour = new Date(now).getHours();
    
    if (nextAppState === 'active') {
      sessionStart = now;
      
      // Track wake-up time (first activity after 4 AM)
      if (currentHour >= 4 && !this.firstActiveTimeToday) {
        this.firstActiveTimeToday = now;
        this.sleepIndicators.push({
          type: 'wake_up',
          timestamp: now,
          confidence: currentHour >= 5 && currentHour <= 10 ? 0.9 : 0.6
        });
      }
      
      // If been inactive for 2+ hours, likely waking from sleep
      if (this.lastInactiveTime && (now - this.lastInactiveTime) > 2 * 60 * 60 * 1000) {
        this.sleepIndicators.push({
          type: 'long_inactive_wake',
          timestamp: now,
          inactiveHours: (now - this.lastInactiveTime) / 1000 / 60 / 60,
          confidence: 0.8
        });
      }
      
    } else if (nextAppState === 'background' || nextAppState === 'inactive') {
      if (sessionStart) {
        const sessionTime = (now - sessionStart) / 1000 / 60;
        this.screenTimeToday += sessionTime;
        
        this.lastInactiveTime = now;
        
        // Track potential bedtime (evening inactivity)
        if (currentHour >= 20 || currentHour <= 3) {
          this.lastActiveTime = now;
          this.sleepIndicators.push({
            type: 'evening_inactive',
            timestamp: now,
            hour: currentHour,
            confidence: currentHour >= 22 ? 0.9 : 0.6
          });
        }
        
        this.saveScreenTime();
      }
    }
  };

  AppState.addEventListener('change', handleAppStateChange);
}
startMotionSleepDetection() {
  // Use existing accelerometer data for sleep detection
  setInterval(() => {
    if (this.accelerometerData.length > 20) {
      const recentMotion = this.accelerometerData.slice(-20);
      const avgMotion = recentMotion.reduce((sum, data) => sum + data, 0) / recentMotion.length;
      
      const now = Date.now();
      const currentHour = new Date(now).getHours();
      
      // Very low motion during typical sleep hours
      if (avgMotion < 1.08 && (currentHour >= 22 || currentHour <= 6)) {
        this.motionHistory.push({
          timestamp: now,
          motion: avgMotion,
          likelySleeping: true,
          confidence: avgMotion < 1.05 ? 0.9 : 0.7
        });
      } else {
        this.motionHistory.push({
          timestamp: now,
          motion: avgMotion,
          likelySleeping: false,
          confidence: 0.8
        });
      }
      
      // Keep only last 12 hours of motion history
      const twelveHoursAgo = now - 12 * 60 * 60 * 1000;
      this.motionHistory = this.motionHistory.filter(m => m.timestamp > twelveHoursAgo);
    }
  }, 5 * 60 * 1000); // Check every 5 minutes
}

startChargingSleepDetection() {
  // Note: This would need expo-battery if available
  // For now, simulate based on time patterns
  setInterval(() => {
    const now = Date.now();
    const currentHour = new Date(now).getHours();
    
    // Most people charge overnight between 10 PM - 7 AM
    if (currentHour >= 22 || currentHour <= 7) {
      // Simulate charging detection (80% of people charge at night)
      if (Math.random() < 0.8) {
        this.chargingEvents.push({
          timestamp: now,
          type: 'likely_charging',
          sleepIndicator: true,
          confidence: 0.7
        });
      }
    }
  }, 60 * 60 * 1000); // Check hourly
}
async loadSleepHistory() {
  const history = await getData('sleepHistory') || [];
  this.sleepPatterns = history;
  
  // Calculate personal sleep time averages
  if (history.length > 0) {
    const avgBedtime = this.calculateAverageTime(history.map(h => h.bedtime));
    const avgWakeTime = this.calculateAverageTime(history.map(h => h.wakeTime));
    
    this.personalSleepPattern = {
      avgBedtime,
      avgWakeTime,
      confidence: Math.min(history.length / 7, 1) // More confident with more data
    };
  }
}

calculateAdvancedSleep(bedtimeIndicators, wakeIndicators, motionData) {
  let estimatedBedtime = null;
  let estimatedWakeTime = null;
  let confidence = 0.5;
  
  // Find best bedtime estimate
  if (bedtimeIndicators.length > 0) {
    const bestBedtime = bedtimeIndicators.reduce((best, current) => 
      current.confidence > best.confidence ? current : best
    );
    estimatedBedtime = bestBedtime.timestamp;
    confidence += bestBedtime.confidence * 0.3;
  }
  
  // Find best wake time estimate
  if (wakeIndicators.length > 0) {
    const bestWakeTime = wakeIndicators.reduce((best, current) => 
      current.confidence > best.confidence ? current : best
    );
    estimatedWakeTime = bestWakeTime.timestamp;
    confidence += bestWakeTime.confidence * 0.3;
  }
  
  // Validate with motion data
  if (motionData.length > 0) {
    const motionSleepPeriod = this.findContinuousSleepPeriod(motionData);
    if (motionSleepPeriod) {
      confidence += 0.2;
      
      // Adjust estimates based on motion data
      if (!estimatedBedtime) estimatedBedtime = motionSleepPeriod.start;
      if (!estimatedWakeTime) estimatedWakeTime = motionSleepPeriod.end;
    }
  }
  
  // Use personal patterns as backup
  if ((!estimatedBedtime || !estimatedWakeTime) && this.personalSleepPattern) {
    confidence += this.personalSleepPattern.confidence * 0.2;
    if (!estimatedBedtime) {
      estimatedBedtime = this.adjustTimeToToday(this.personalSleepPattern.avgBedtime);
    }
    if (!estimatedWakeTime) {
      estimatedWakeTime = this.adjustTimeToToday(this.personalSleepPattern.avgWakeTime);
    }
  }
  
  // Calculate duration and apply constraints
  if (estimatedBedtime && estimatedWakeTime) {
    let duration = (estimatedWakeTime - estimatedBedtime) / 1000 / 60 / 60;
    
    // Handle crossing midnight
    if (duration < 0) duration += 24;
    
    // Apply realistic constraints
    if (duration > 12) duration = 12;
    if (duration < 3) duration = this.getDefaultSleepForPerson();
    
    this.estimatedSleepHours = Math.round(duration * 10) / 10;
    this.sleepConfidence = Math.min(confidence, 1.0);
    
    // Store for learning
    this.saveSleepPattern(estimatedBedtime, estimatedWakeTime, duration);
  }
}
analyzeSleepPatterns() {
  const now = Date.now();
  
  // Combine all sleep indicators for intelligent estimation
  const recentIndicators = this.sleepIndicators.filter(
    indicator => (now - indicator.timestamp) < 24 * 60 * 60 * 1000 // Last 24 hours
  );
  
  // Find most confident bedtime indicator
  const bedtimeIndicators = recentIndicators.filter(i => 
    i.type === 'evening_inactive' || i.type === 'long_inactive_start'
  );
  
  // Find most confident wake time indicator  
  const wakeIndicators = recentIndicators.filter(i => 
    i.type === 'wake_up' || i.type === 'long_inactive_wake'
  );
  
  // Combine with motion data
  const sleepMotionPeriods = this.motionHistory.filter(m => m.likelySleeping);
  
  // Calculate smart sleep estimation
  this.calculateAdvancedSleep(bedtimeIndicators, wakeIndicators, sleepMotionPeriods);
}
// ADD ADVANCED SLEEP PATTERN DETECTION
startAdvancedSleepTracking() {
  // Monitor motion for sleep detection
  this.startMotionSleepDetection();
  
  // Monitor charging patterns (many people charge overnight)
  this.startChargingSleepDetection();
  
  // Learn personal sleep patterns over time
  this.loadSleepHistory();
  
  // Analyze sleep patterns every 30 minutes
  setInterval(() => {
    this.analyzeSleepPatterns();
  }, 30 * 60 * 1000);
}

  startActivityTracking() {
    Accelerometer.setUpdateInterval(5000);
    
    Accelerometer.addListener(accelerometerData => {
      const { x, y, z } = accelerometerData;
      const acceleration = Math.sqrt(x * x + y * y + z * z);
      
      this.accelerometerData.push(acceleration);
      
      if (this.accelerometerData.length > 12) {
        this.accelerometerData.shift();
      }
      
      this.calculateActivityLevel();
    });
  }

  calculateActivityLevel() {
    const stepsPerHour = this.stepCount / (new Date().getHours() || 1);
    const avgAcceleration = this.accelerometerData.length > 0 
      ? this.accelerometerData.reduce((a, b) => a + b, 0) / this.accelerometerData.length 
      : 1;
    
    const stepScore = Math.min(stepsPerHour / 500, 1) * 5;
    const motionScore = Math.min(avgAcceleration / 2, 1) * 5;
    
    this.activityLevel = Math.round(stepScore + motionScore);
  }
analyzeCalendarComplexity(events) {
  let complexityScore = 0;
  let meetingDensity = 0;
  let backToBackMeetings = 0;
  
  // Sort events by start time
  const sortedEvents = events.sort((a, b) => 
    new Date(a.startDate) - new Date(b.startDate)
  );
  
  for (let i = 0; i < sortedEvents.length; i++) {
    const event = sortedEvents[i];
    const duration = new Date(event.endDate) - new Date(event.startDate);
    const durationHours = duration / 1000 / 60 / 60;
    
    // Longer meetings = more stress
    if (durationHours > 2) complexityScore += 2;
    else if (durationHours > 1) complexityScore += 1;
    
    // Check for back-to-back meetings
    if (i < sortedEvents.length - 1) {
      const nextEvent = sortedEvents[i + 1];
      const gap = new Date(nextEvent.startDate) - new Date(event.endDate);
      const gapMinutes = gap / 1000 / 60;
      
      if (gapMinutes < 15) { // Less than 15 min between meetings
        backToBackMeetings++;
        complexityScore += 1;
      }
    }
    
    // Meeting titles that suggest high stress
    const stressKeywords = ['urgent', 'critical', 'emergency', 'deadline', 'review', 'performance'];
    if (stressKeywords.some(keyword => 
      event.title.toLowerCase().includes(keyword))) {
      complexityScore += 1;
    }
  }
  
  // Calculate meeting density (meetings per hour of workday)
  const workDayHours = 8;
  meetingDensity = events.length / workDayHours;
  
  this.calendarComplexity = {
    totalEvents: events.length,
    complexityScore,
    backToBackMeetings,
    meetingDensity,
    stressLevel: Math.min(Math.round(complexityScore), 10)
  };
}
startIntelligentCalendarSimulation() {
  // Much more sophisticated simulation based on real patterns
  const patterns = this.loadCalendarPatterns();
  
  setInterval(() => {
    const simulatedEvents = this.generateRealisticCalendarDay(patterns);
    this.calendarEvents = simulatedEvents.count;
    this.calendarComplexity = simulatedEvents.complexity;
  }, 60 * 60 * 1000); // Update hourly
  
  // Initial generation
  const simulatedEvents = this.generateRealisticCalendarDay(patterns);
  this.calendarEvents = simulatedEvents.count;
  this.calendarComplexity = simulatedEvents.complexity;
}

generateRealisticCalendarDay(patterns) {
  const now = new Date();
  const currentHour = now.getHours();
  const dayOfWeek = now.getDay();
  const dayOfMonth = now.getDate();
  
  let baseEventCount = 0;
  let complexity = { complexityScore: 0, backToBackMeetings: 0, meetingDensity: 0 };
  
  // Day-of-week patterns (based on real workplace data)
  const dayMultipliers = {
    0: 0.1, // Sunday
    1: 0.7, // Monday (lighter, people catching up)
    2: 1.2, // Tuesday (busy day)
    3: 1.3, // Wednesday (peak meeting day)
    4: 1.1, // Thursday (still busy)
    5: 0.8, // Friday (wrapping up)
    6: 0.2  // Saturday
  };
  
  // Time-of-day patterns
  if (currentHour >= 9 && currentHour <= 11) {
    baseEventCount += 2; // Morning meeting block
  } else if (currentHour >= 14 && currentHour <= 16) {
    baseEventCount += 2; // Afternoon meeting block
  } else if (currentHour >= 11 && currentHour <= 14) {
    baseEventCount += 1; // Lunch period, fewer meetings
  }
  
  // Apply day multiplier
  baseEventCount = Math.round(baseEventCount * dayMultipliers[dayOfWeek]);
  
  // Monthly patterns (end of month = more busy)
  if (dayOfMonth > 25) {
    baseEventCount += 1; // End of month busy-ness
    complexity.complexityScore += 1;
  }
  
  // Seasonal patterns (if you want to add)
  const month = now.getMonth();
  if (month === 11 || month === 0) { // December/January
    baseEventCount *= 0.8; // Holiday slowdown
  } else if (month === 8 || month === 2) { // September/March
    baseEventCount *= 1.2; // Back-to-school/spring busy periods
  }
  
  // Add randomness but keep realistic
  const randomFactor = 0.5 + Math.random(); // 0.5 to 1.5 multiplier
  baseEventCount = Math.round(baseEventCount * randomFactor);
  
  // Calculate complexity based on event count
  if (baseEventCount > 4) {
    complexity.complexityScore += 3;
    complexity.backToBackMeetings = Math.floor(baseEventCount * 0.4);
  } else if (baseEventCount > 2) {
    complexity.complexityScore += 1;
    complexity.backToBackMeetings = Math.floor(baseEventCount * 0.2);
  }
  
  complexity.meetingDensity = baseEventCount / 8; // Per 8-hour workday
  complexity.stressLevel = Math.min(Math.round(complexity.complexityScore), 10);
  
  return {
    count: Math.max(0, baseEventCount),
    complexity
  };
}
calculateAdvancedStressLevel() {
  let stressScore = 0;
  
  // Enhanced calendar stress calculation
  if (this.hasRealCalendarData && this.calendarComplexity) {
    // Real calendar data - use sophisticated analysis
    stressScore += this.calendarComplexity.stressLevel * 0.4; // Up to 4 points
    stressScore += this.calendarComplexity.backToBackMeetings * 0.5; // Back-to-back penalty
    
    if (this.calendarComplexity.meetingDensity > 0.5) { // More than 4 meetings in 8 hours
      stressScore += 2;
    }
  } else {
    // Simulated data - use basic calculation
    const calendarStress = Math.min(this.calendarEvents / 4, 1) * 3;
    stressScore += calendarStress;
  }
  
  // ... rest of your existing stress calculation ...
  
  return Math.min(Math.round(stressScore), 10);
}
async getRealCalendarEvents() {
  try {
    // Get all calendars
    const calendars = await Calendar.getCalendarsAsync(Calendar.EntityTypes.EVENT);
    
    if (calendars.length === 0) {
      this.calendarEvents = 0;
      return;
    }
    
    // Get today's events
    const today = new Date();
    const startOfDay = new Date(today);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(today);
    endOfDay.setHours(23, 59, 59, 999);
    
    // Get events from all calendars
    const allEvents = await Calendar.getEventsAsync(
      calendars.map(cal => cal.id),
      startOfDay,
      endOfDay
    );
    
    // Analyze event complexity for stress calculation
    this.analyzeCalendarComplexity(allEvents);
    
    this.calendarEvents = allEvents.length;
    this.hasRealCalendarData = true;
    
  } catch (error) {
    console.log('Error getting calendar events:', error);
    this.startIntelligentCalendarSimulation();
  }
}
async startRealCalendarTracking() {
  try {
    // Request calendar permissions
    const { status } = await Calendar.requestCalendarPermissionsAsync();
    
    if (status === 'granted') {
      await this.getRealCalendarEvents();
      
      // Update calendar data every hour
      setInterval(() => {
        this.getRealCalendarEvents();
      }, 60 * 60 * 1000);
      
    } else {
      // Fall back to intelligent simulation if no permission
      this.startIntelligentCalendarSimulation();
    }
  } catch (error) {
    console.log('Calendar error, using smart simulation:', error);
    this.startIntelligentCalendarSimulation();
  }
}


estimateSleepHours() {
  if (this.estimatedSleepHours && this.sleepConfidence > 0.6) {
    return this.estimatedSleepHours;
  }
  
  // Fallback to basic method if advanced detection fails
  return this.basicSleepEstimation();
}
findContinuousSleepPeriod(motionData) {
  // Find longest continuous period of low motion
  let longestPeriod = null;
  let currentPeriod = null;
  
  for (const motion of motionData) {
    if (motion.likelySleeping) {
      if (!currentPeriod) {
        currentPeriod = { start: motion.timestamp, end: motion.timestamp };
      } else {
        currentPeriod.end = motion.timestamp;
      }
    } else {
      if (currentPeriod) {
        const duration = currentPeriod.end - currentPeriod.start;
        if (!longestPeriod || duration > (longestPeriod.end - longestPeriod.start)) {
          longestPeriod = currentPeriod;
        }
        currentPeriod = null;
      }
    }
  }
  
  return longestPeriod;
}

async saveSleepPattern(bedtime, wakeTime, duration) {
  const sleepData = {
    date: new Date().toDateString(),
    bedtime,
    wakeTime,
    duration,
    confidence: this.sleepConfidence
  };
  
  let history = await getData('sleepHistory') || [];
  history.push(sleepData);
  
  // Keep only last 30 days
  if (history.length > 30) {
    history = history.slice(-30);
  }
  
  await storeData('sleepHistory', history);
}

calculateAverageTime(timestamps) {
  // Convert timestamps to hours and average them
  const hours = timestamps.map(ts => new Date(ts).getHours() + new Date(ts).getMinutes()/60);
  return hours.reduce((sum, h) => sum + h, 0) / hours.length;
}

getDefaultSleepForPerson() {
  // Use learned average or reasonable default
  return this.personalSleepPattern ? 
    (this.personalSleepPattern.avgWakeTime - this.personalSleepPattern.avgBedtime) : 7.5;
}

basicSleepEstimation() {
  // Fallback to your current method
  if (!this.lastActiveTime || !this.firstActiveTimeToday) {
    return 7;
  }
  
  const sleepStart = new Date(this.lastActiveTime);
  const sleepEnd = new Date(this.firstActiveTimeToday);
  
  if (sleepEnd < sleepStart) {
    sleepEnd.setDate(sleepEnd.getDate() + 1);
  }
  
  let sleepDuration = (sleepEnd - sleepStart) / 1000 / 60 / 60;
  
  if (sleepDuration > 12) sleepDuration = 12;
  if (sleepDuration < 3) sleepDuration = 7;
  
  return Math.round(sleepDuration * 10) / 10;
}
resetDailyTracking() {
  const now = new Date();
  const today = now.toDateString();
  
  if (this.lastResetDate !== today) {
    this.firstActiveTimeToday = null; // Reset for new day
    this.lastResetDate = today;
  }
}

  async saveScreenTime() {
    await storeData('screenTime', Math.round(this.screenTimeToday / 60 * 10) / 10);
  }

  getLastActiveTime() {
    const lastNight = new Date();
    lastNight.setHours(23, 30, 0, 0);
    return lastNight.getTime();
  }

  getFirstActiveTime() {
    const thisMorning = new Date();
    thisMorning.setHours(7, 30, 0, 0);
    return thisMorning.getTime();
  }

  getTrackedData() {
  const trends = this.calculateTrends();
  
  return {
    steps: this.stepCount,
    screenTime: Math.round(this.screenTimeToday / 60 * 10) / 10,
    activity: this.activityLevel, 
    sleep: this.estimatedSleepHours || 7,
    calendarLoad: this.calendarEvents,
    stress: this.calculateAdvancedStressLevel(),
    
    // ADD REAL TRENDS:
    trends: trends,
    };
  }
// ADD this method to AutoTracker class:
async calculateRealTrends() {
  try {
    // Get historical data that's already being saved
    const historicalData = await getData('historicalData') || [];
    
    if (historicalData.length < 2) {
      return null; // Need at least 2 days of data
    }
    
    // Get yesterday's data and today's data
    const today = historicalData[historicalData.length - 1] || {};
    const yesterday = historicalData[historicalData.length - 2] || {};
    
    const trends = {};
    
    // Steps trend
    if (yesterday.steps && today.steps) {
      const stepChange = ((today.steps - yesterday.steps) / yesterday.steps) * 100;
      if (Math.abs(stepChange) > 5) { // Only show if >5% change
        trends.steps = {
          percentage: Math.round(Math.abs(stepChange)),
          direction: stepChange > 0 ? 'up' : 'down'
        };
      }
    }
    
    // Activity trend
    if (yesterday.activityLevel && today.activityLevel) {
      const activityChange = ((today.activityLevel - yesterday.activityLevel) / yesterday.activityLevel) * 100;
      if (Math.abs(activityChange) > 10) { // Only show if >10% change
        trends.activity = {
          percentage: Math.round(Math.abs(activityChange)),
          direction: activityChange > 0 ? 'up' : 'down'
        };
      }
    }
    
    // Sleep trend
    if (yesterday.estimatedSleep && today.estimatedSleep) {
      const sleepChange = ((today.estimatedSleep - yesterday.estimatedSleep) / yesterday.estimatedSleep) * 100;
      if (Math.abs(sleepChange) > 8) { // Only show if >8% change
        trends.sleep = {
          percentage: Math.round(Math.abs(sleepChange)),
          direction: sleepChange > 0 ? 'up' : 'down'
        };
      }
    }
    
    console.log('📈 Calculated trends:', trends);
    return trends;
    
  } catch (error) {
    console.log('Trend calculation error:', error);
    return null;
  }
}
calculateStressLevel() {
  let stressScore = 0;
  
  // 1. Calendar/Meeting stress (0-3 points)
  const calendarStress = Math.min(this.calendarEvents / 4, 1) * 3;
  stressScore += calendarStress;
  
  // 2. Screen time stress (0-4 points) - More nuanced
  const screenTimeHours = this.screenTimeToday / 60;
  if (screenTimeHours > 8) {
    stressScore += 4; // Very high screen time
  } else if (screenTimeHours > 6) {
    stressScore += 3; // High screen time
  } else if (screenTimeHours > 4) {
    stressScore += 2; // Moderate screen time
  } else if (screenTimeHours > 2) {
    stressScore += 1; // Some screen time
  }
  // 0-2 hours = no screen time stress
  
  // 3. Activity deficiency stress (0-2 points)
  if (this.stepCount < 2000) {
    stressScore += 2; // Very low activity
  } else if (this.stepCount < 5000) {
    stressScore += 1; // Low activity
  }
  
  // 4. Sleep-based stress (0-2 points)
  const estimatedSleep = this.estimateSleepHours();
  if (estimatedSleep < 6) {
    stressScore += 2; // Poor sleep
  } else if (estimatedSleep < 7) {
    stressScore += 1; // Suboptimal sleep
  }
  
  // 5. Time-based stress (0-1 point)
  const currentHour = new Date().getHours();
  const dayOfWeek = new Date().getDay();
  
  // Higher stress during typical work hours on weekdays
  if (dayOfWeek >= 1 && dayOfWeek <= 5 && currentHour >= 9 && currentHour <= 17) {
    if (this.activityLevel < 3) { // Low activity during work hours
      stressScore += 1;
    }
  }
  
  // Late night phone usage adds stress
  if (currentHour >= 23 || currentHour <= 5) {
    stressScore += 1;
  }
  
  return Math.min(Math.round(stressScore), 10);
}
}

const autoTracker = new AutoTracker();

// Data storage functions (UNCHANGED)
const storeData = async (key, value) => {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value));
  } catch (error) {
    console.error('Error storing data:', error);
  }
};

const getData = async (key) => {
  try {
    const value = await AsyncStorage.getItem(key);
    return value ? JSON.parse(value) : null;
  } catch (error) {
    console.error('Error getting data:', error);
    return null;
  }
};

// Enhanced micro-action suggestions (UNCHANGED LOGIC)
const getMicroAction = (sleepHours, screenTime, currentHour, activityLevel, stressLevel, steps) => {
  const suggestions = {
    lowActivity: [
      `You've only taken ${steps} steps today. Take a 2-minute walk! 🚶‍♂️`,
      "Stand up and do 10 jumping jacks to boost circulation ⚡",
      "Try desk exercises - shoulder rolls and neck stretches 🤸‍♀️",
      "Walk to get a glass of water and back 💧",
      "Do 5 deep breathing exercises while standing 🧘‍♀️"
    ],
    highScreenTime: [
      `You've been on screens for ${screenTime}h today. Time for a break! 📱`,
      "Follow the 20-20-20 rule: Look 20 feet away for 20 seconds 👀",
      "Close your eyes and rest them for 1 minute 😌",
      "Go outside for 5 minutes without your phone 🌿",
      "Do some eye exercises - blink slowly 10 times ✨"
    ],
    poorSleep: [
      `Only ${sleepHours}h sleep detected. Avoid caffeine after 2 PM ☕`,
      "Take a 10-minute power nap if possible 😴",
      "Get some natural sunlight to boost alertness ☀️",
      "Do gentle stretches to combat fatigue 🤸‍♀️",
      "Stay hydrated - dehydration worsens tiredness 💧"
    ],
    highStress: [
      "High calendar load detected. Take 5 deep breaths 🧘‍♀️",
      "Do a 2-minute meditation to reset your mind 🎯",
      "Step away from your workspace for a moment 🚶‍♀️",
      "Practice progressive muscle relaxation 💆‍♀️",
      "Listen to calming music for 3 minutes 🎵"
    ],
    contextual: {
      morning: [
        "Start your day with 2 minutes of stretching 🌅",
        "Drink water before coffee to hydrate 💧",
        "Take 10 deep breaths of fresh air 🌬️",
        "Set 3 positive intentions for the day ✨"
      ],
      afternoon: [
        "Prevent the afternoon slump with a 3-minute walk 🚶‍♂️",
        "Have a healthy snack to maintain energy 🍎",
        "Do 10 desk push-ups 💪",
        "Practice the 4-7-8 breathing technique 🧘‍♀️"
      ],
      evening: [
        "Wind down with gentle stretching 🌙",
        "Prepare for tomorrow to reduce evening stress 📝",
        "Dim the lights to signal bedtime approach 💡",
        "Practice gratitude - think of 3 good things 🙏"
      ]
    }
  };

  let relevantSuggestions = [];
  
  if (stressLevel > 6) relevantSuggestions.push(...suggestions.highStress);
  if (steps < 2000) relevantSuggestions.push(...suggestions.lowActivity);
  if (screenTime > 6) relevantSuggestions.push(...suggestions.highScreenTime);
  if (sleepHours < 6) relevantSuggestions.push(...suggestions.poorSleep);
  
  if (currentHour >= 6 && currentHour <= 10) {
    relevantSuggestions.push(...suggestions.contextual.morning);
  } else if (currentHour >= 13 && currentHour <= 16) {
    relevantSuggestions.push(...suggestions.contextual.afternoon);
  } else if (currentHour >= 18) {
    relevantSuggestions.push(...suggestions.contextual.evening);
  }
  
  if (relevantSuggestions.length === 0) {
    relevantSuggestions = suggestions.lowActivity;
  }
  
  return relevantSuggestions[Math.floor(Math.random() * relevantSuggestions.length)];
};

// Animated Metric Component
const AnimatedMetric = ({ icon, value, label, color, trendData, delay = 0 }) => {
  const scaleAnim = useRef(new Animated.Value(0)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(scaleAnim, {
        toValue: 1,
        duration: 600,
        delay: delay,
        useNativeDriver: true,
      }),
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 600,
        delay: delay,
        useNativeDriver: true,
      }),
    ]).start();
  }, []);

  // Safe trend rendering
  const renderTrend = () => {
    if (!trendData) {
      return null;
    }
    
    const isPositive = trendData.direction === 'up';
    const iconName = isPositive ? "trending-up" : "trending-down";
    const color = isPositive ? "#10B981" : "#EF4444";
    const sign = isPositive ? "+" : "-";
    
    return (
      <View style={styles.trendIndicator}>
        <Ionicons name={iconName} size={12} color={color} />
        <Text style={[styles.trendText, { color: color }]}>
          {sign}{trendData.percentage}%
        </Text>
      </View>
    );
  };

  return (
    <Animated.View 
      style={[
        styles.modernMetric, 
        { 
          transform: [{ scale: scaleAnim }], 
          opacity: opacityAnim 
        }
      ]}
    >
      <View style={[styles.metricIconContainer, { backgroundColor: color }]}>
        <Ionicons name={icon} size={28} color="#FFFFFF" />
      </View>
      <View style={styles.metricContent}>
        <Text style={styles.modernMetricValue}>{value}</Text>
        <Text style={styles.modernMetricLabel}>{label}</Text>
        {renderTrend()}
      </View>
    </Animated.View>
  );
};
const LoadingDots = () => {
  const opacity1 = useRef(new Animated.Value(0.3)).current;
  const opacity2 = useRef(new Animated.Value(0.3)).current;
  const opacity3 = useRef(new Animated.Value(0.3)).current;

  useEffect(() => {
    const animate = () => {
      Animated.sequence([
        Animated.timing(opacity1, { toValue: 1, duration: 400, useNativeDriver: true }),
        Animated.timing(opacity2, { toValue: 1, duration: 400, useNativeDriver: true }),
        Animated.timing(opacity3, { toValue: 1, duration: 400, useNativeDriver: true }),
        Animated.timing(opacity1, { toValue: 0.3, duration: 400, useNativeDriver: true }),
        Animated.timing(opacity2, { toValue: 0.3, duration: 400, useNativeDriver: true }),
        Animated.timing(opacity3, { toValue: 0.3, duration: 400, useNativeDriver: true }),
      ]).start(() => animate());
    };
    animate();
  }, []);

  return (
    <View style={styles.loadingDots}>
      <Animated.View style={[styles.loadingDot, { opacity: opacity1 }]} />
      <Animated.View style={[styles.loadingDot, { opacity: opacity2 }]} />
      <Animated.View style={[styles.loadingDot, { opacity: opacity3 }]} />
    </View>
  );
};
// Dashboard Component (ENHANCED DESIGN, SAME FUNCTIONALITY)
const Dashboard = () => {
  const [energyLevel, setEnergyLevel] = useState(5);
  const [isLoadingSuggestion, setIsLoadingSuggestion] = useState(true);
  const [isExecutingAction, setIsExecutingAction] = useState(false);

  const [autoData, setAutoData] = useState({
    sleep: 7,
    screenTime: 0,
    activity: 0,
    stress: 0,
    steps: 0,
    calendarLoad: 0
  });
  const [weekData, setWeekData] = useState([5, 6, 4, 7, 5, 6, 5]);
  const [suggestion, setSuggestion] = useState('');
  const [isAutoTrackingActive, setIsAutoTrackingActive] = useState(false);

  // Animation values
  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(50)).current;

  useEffect(() => {
    initializeAutoTracking();
    loadStoredData();
    
    // Entrance animations
    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 800,
        useNativeDriver: true,
      }),
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 800,
        useNativeDriver: true,
      }),
    ]).start();
    
    const interval = setInterval(() => {
      updateAutoData();
    }, 30000);
    
    return () => clearInterval(interval);
  }, []);
  const executeAction = async () => {
  setIsExecutingAction(true);
  
  // Simulate micro-action execution (2-3 second process)
  await new Promise(resolve => setTimeout(resolve, 2500));
  
  // Here you could add actual functionality like:
  // - Start a timer for the micro-action
  // - Send a notification reminder
  // - Track completion in analytics
  // - Update user progress
  
  setIsExecutingAction(false);
  Alert.alert(
    "Micro-Action Started! 🎯", 
    "Great! Remember to complete your micro-action. You've got this!",
    [{ text: "Got it!" }]
  );
};
const initializeAutoTracking = async () => {
  setIsLoadingSuggestion(true); // Start loading
  
  try {
    await autoTracker.initialize();
    setIsAutoTrackingActive(true);
    updateAutoData();
    setIsLoadingSuggestion(false); // Stop loading after data is ready
  } catch (error) {
    console.log('Auto-tracking initialization failed:', error);
    setIsLoadingSuggestion(false); // Stop loading even on error
    Alert.alert(
      'Auto-tracking Setup',
      'Some automatic features require permissions. You can still track manually.',
      [{ text: 'OK' }]
    );
  }
};

// UPDATE this function in Dashboard:
const updateAutoData = async () => {
  if (autoTracker.isTracking) {
    const trackedData = await autoTracker.getTrackedData(); // Make it async
    setAutoData(trackedData);
    generateSuggestion(trackedData);
    storeData('autoData', trackedData);
  }
};

  const loadStoredData = async () => {
    const stored = await getData('autoData');
    if (stored) setAutoData(stored);
    
    const storedWeek = await getData('weekData');
    if (storedWeek) setWeekData(storedWeek);
  };

const generateSuggestion = (data = autoData) => {
  setIsLoadingSuggestion(true); // Show loading when regenerating
  
  const currentHour = new Date().getHours();
  const newSuggestion = getMicroAction(
    data.sleep,
    data.screenTime,
    currentHour,
    data.activity,
    data.stress,
    data.steps
  );
  
  // Simulate brief processing time for better UX
  setTimeout(() => {
    setSuggestion(newSuggestion);
    setIsLoadingSuggestion(false);
  }, 800);
};


  const updateEnergyLevel = (level) => {
    setEnergyLevel(level);
    const newWeekData = [...weekData.slice(1), level];
    setWeekData(newWeekData);
    storeData('weekData', newWeekData);
  };

  return (
    <ScrollView style={styles.modernContainer} showsVerticalScrollIndicator={false}>
      {/* Header with gradient background */}
      <View style={styles.modernHeader}>
        <Animated.View 
          style={[
            styles.headerContent,
            {
              opacity: fadeAnim,
              transform: [{ translateY: slideAnim }]
            }
          ]}
        >
          <Text style={styles.modernTitle}>VivaPulse</Text>
          <Text style={styles.modernSubtitle}>AI Powered Micro Energy Optimizer</Text>
          <View style={styles.statusContainer}>
            <View style={[styles.statusDot, { backgroundColor: isAutoTrackingActive ? '#37ff30ff' : '#EF4444' }]} />
            <Text style={[styles.statusText, { color: isAutoTrackingActive ? '#37ff30ff' : '#EF4444' }]}>
              {isAutoTrackingActive ? 'Auto-tracking Active' : 'Manual Mode'}
            </Text>
          </View>
        </Animated.View>
      </View>

      <View style={styles.contentContainer}>
        {/* Enhanced Energy Level Selector */}
        <Animated.View 
          style={[
            styles.modernCard,
            {
              opacity: fadeAnim,
              transform: [{ translateY: slideAnim }]
            }
          ]}
        >
          <Text style={styles.modernCardTitle}>How's your energy right now? ⚡</Text>
          <View style={styles.modernEnergyButtons}>
            {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((level) => (
              <TouchableOpacity
                key={level}
                style={[
                  styles.modernEnergyButton,
                  energyLevel === level && styles.selectedModernEnergyButton
                ]}
                onPress={() => updateEnergyLevel(level)}
                activeOpacity={0.8}
              >
                <Text style={[
                  styles.modernEnergyButtonText,
                  energyLevel === level && styles.selectedModernEnergyButtonText
                ]}>
                  {level}
                </Text>
                {energyLevel === level && (
                  <View style={styles.selectionIndicator}>
                    <Ionicons name="star" size={12} color="#FCD34D" />
                  </View>
                )}
              </TouchableOpacity>
            ))}
          </View>
          <View style={styles.energyLabels}>
            <Text style={styles.energyLabelText}>😴 Low Energy</Text>
            <Text style={styles.energyLabelText}>🔥 Peak Energy</Text>
          </View>
        </Animated.View>

        {/* Enhanced Smart Suggestion Card */}
        <Animated.View 
  style={[
    styles.suggestionCard,
    {
      opacity: fadeAnim,
      transform: [{ translateY: slideAnim }]
    }
  ]}
>
  <View style={styles.suggestionHeader}>
    <View style={styles.suggestionTitleContainer}>
      <Ionicons name="bulb" size={28} color="#FFFFFF" style={styles.suggestionIcon} />
      <Text style={styles.suggestionTitle}>AI Smart Suggestion</Text>
    </View>
    <TouchableOpacity 
      style={[styles.refreshButton, isLoadingSuggestion && styles.refreshButtonDisabled]}
      onPress={() => !isLoadingSuggestion && generateSuggestion()}
      activeOpacity={0.8}
      disabled={isLoadingSuggestion}
    >
      <Ionicons 
        name={isLoadingSuggestion ? "hourglass" : "refresh"} 
        size={20} 
        color="#FFFFFF" 
      />
    </TouchableOpacity>
  </View>
  
  <View style={styles.suggestionContent}>
    {isLoadingSuggestion ? (
      <View style={styles.loadingContainer}>
        <View style={styles.loadingDots}>
          <View style={[styles.loadingDot, styles.loadingDot1]} />
          <View style={[styles.loadingDot, styles.loadingDot2]} />
          <View style={[styles.loadingDot, styles.loadingDot3]} />
        </View>
        <Text style={styles.loadingText}>Analyzing your patterns...</Text>
      </View>
    ) : (
      <Text style={styles.suggestionText}>{suggestion}</Text>
    )}
  </View>
  
  <TouchableOpacity 
    style={[
      styles.actionButton, 
      (isLoadingSuggestion || isExecutingAction) && styles.actionButtonDisabled
    ]} 
    activeOpacity={0.8}
    onPress={executeAction}
    disabled={isLoadingSuggestion || isExecutingAction}
  >
    {isExecutingAction ? (
      <View style={styles.loadingContainer}>
        <View style={styles.loadingDots}>
          <View style={[styles.loadingDot, styles.loadingDot1]} />
          <View style={[styles.loadingDot, styles.loadingDot2]} />
          <View style={[styles.loadingDot, styles.loadingDot3]} />
        </View>
        <Text style={styles.actionButtonText}>Starting Action...</Text>
      </View>
    ) : (
      <>
        <Text style={styles.actionButtonText}>
          {isLoadingSuggestion ? "Preparing..." : "Start Micro-Action"}
        </Text>
        <Ionicons 
          name="arrow-forward" 
          size={16} 
          color="#FFFFFF" 
        />
      </>
    )}
  </TouchableOpacity>
</Animated.View>


        {/* Enhanced Auto-tracked Metrics */}
        <Animated.View 
          style={[
            styles.modernCard,
            {
              opacity: fadeAnim,
              transform: [{ translateY: slideAnim }]
            }
          ]}
        >
          <Text style={styles.modernCardTitle}>📊 Auto-Detected Metrics</Text>
          <View style={styles.modernMetricsGrid}>
            <AnimatedMetric
              icon="footsteps"
              value={autoData.steps.toLocaleString()}
              label="Steps Today"
              color="#3B82F6"
              trendData={autoData.trends?.steps}              
              delay={100}
            />
            <AnimatedMetric
              icon="phone-portrait"
              value={`${autoData.screenTime}h`}
              label="Screen Time"
              color="#8B5CF6"
              trendData={autoData.trends?.screenTime}
              delay={200}
            />
            <AnimatedMetric
              icon="flash"
              value={`${autoData.activity}/10`}
              label="Activity Level"
              color="#10B981"
              trendData={autoData.trends?.activity}
              delay={300}
            />
            <AnimatedMetric
              icon="alert-circle"
              value={`${autoData.stress}/10`}
              label="Stress Level"
              color="#F59E0B"
              delay={400}
            />
            <AnimatedMetric
              icon="moon"
              value={`${autoData.sleep}h`}
              label="Est. Sleep"
              color="#6366F1"
              trendData={autoData.trends?.sleep}
              delay={500}
            />
            <AnimatedMetric
              icon="calendar"
              value={autoData.calendarLoad}
              label="Calendar Events"
              color="#EC4899"
              delay={600}
            />
          </View>
        </Animated.View>

        {/* Enhanced Energy Trend Chart */}
        <Animated.View 
          style={[
            styles.modernCard,
            {
              opacity: fadeAnim,
              transform: [{ translateY: slideAnim }]
            }
          ]}
        >
          <Text style={styles.modernCardTitle}>📈 7-Day Energy Trend</Text>
          <LineChart
            data={{
              labels: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
              datasets: [{
                data: weekData,
                strokeWidth: 4,
                color: (opacity = 1) => `rgba(59, 130, 246, ${opacity})`,
              }]
            }}
            width={screenWidth - 60}
            height={220}
            chartConfig={{
              backgroundColor: 'transparent',
              backgroundGradientFrom: '#3B82F6',
              backgroundGradientFromOpacity: 0.8,
              backgroundGradientTo: '#8B5CF6',
              backgroundGradientToOpacity: 0.8,
              decimalPlaces: 0,
              color: (opacity = 1) => `rgba(255, 255, 255, ${opacity})`,
              labelColor: (opacity = 1) => `rgba(255, 255, 255, ${opacity})`,
              style: { borderRadius: 20 },
              propsForDots: {
                r: '8',
                strokeWidth: '3',
                stroke: '#FFFFFF',
                fill: '#3B82F6'
              },
              propsForBackgroundLines: {
                strokeDasharray: "5,5",
                stroke: "rgba(255,255,255,0.2)"
              }
            }}
            style={styles.modernChart}
            bezier
          />
        </Animated.View>
      </View>
    </ScrollView>
  );
};

// Auto Tracking Component (ENHANCED DESIGN, SAME FUNCTIONALITY)
const AutoTracking = () => {
  const [permissions, setPermissions] = useState({
    sensors: false,
    calendar: false,
    notifications: false,
    location: false
  });
  const [realTimeData, setRealTimeData] = useState({
    currentSteps: 0,
    currentActivity: 0,
    sessionScreenTime: 0
  });

  const fadeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    checkPermissions();
    
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 800,
      useNativeDriver: true,
    }).start();
    
    const interval = setInterval(() => {
      updateRealTimeData();
    }, 5000);
    
    return () => clearInterval(interval);
  }, []);

const checkPermissions = async () => {
  try {
    const sensorAvailable = await Pedometer.isAvailableAsync();
    const { status: notificationStatus } = await Notifications.getPermissionsAsync();
    
    // Check calendar permission
    let calendarGranted = false;
    try {
      const Calendar = require('expo-calendar');
      const calendarStatus = await Calendar.getCalendarPermissionsAsync();
      calendarGranted = calendarStatus.status === 'granted';
      console.log('Calendar permission check:', calendarStatus.status);
    } catch (error) {
      console.log('Calendar check failed:', error);
    }
    
    // Check location permission  
    let locationGranted = false;
    try {
      const Location = require('expo-location');
      const locationStatus = await Location.getForegroundPermissionsAsync();
      locationGranted = locationStatus.status === 'granted';
      console.log('Location permission check:', locationStatus.status);
    } catch (error) {
      console.log('Location check failed:', error);
    }
    
    setPermissions({
      sensors: sensorAvailable,
      calendar: calendarGranted,
      notifications: notificationStatus === 'granted',
      location: locationGranted
    });
    
  } catch (error) {
    console.log('Permission check error:', error);
  }
};

  const updateRealTimeData = () => {
    if (autoTracker.isTracking) {
      const data = autoTracker.getTrackedData();
      setRealTimeData({
        currentSteps: data.steps,
        currentActivity: data.activity,
        sessionScreenTime: Math.round(autoTracker.screenTimeToday / 60 * 10) / 10
      });
    }
  };
const requestPermission = async (type) => {
  try {
    switch (type) {
      case 'calendar':
        console.log('📅 Requesting calendar permission...');
        const Calendar = require('expo-calendar');
        const result = await Calendar.requestCalendarPermissionsAsync();
        console.log('Calendar permission result:', result.status);
        
        if (result.status === 'granted') {
          Alert.alert('Success! ✅', 'Calendar access is now enabled!');
          
          // Force update the permissions state immediately
          setPermissions(prev => ({
            ...prev,
            calendar: true
          }));
        } else {
          Alert.alert('Permission Denied', 'Calendar access was not granted.');
        }
        break;
        
      case 'location':
        console.log('📍 Requesting location permission...');
        const Location = require('expo-location');
        const locationResult = await Location.requestForegroundPermissionsAsync();
        console.log('Location permission result:', locationResult.status);
        
        if (locationResult.status === 'granted') {
          Alert.alert('Success! ✅', 'Location access is now enabled!');
          
          // Force update the permissions state immediately
          setPermissions(prev => ({
            ...prev,
            location: true
          }));
        } else {
          Alert.alert('Permission Denied', 'Location access was not granted.');
        }
        break;
        
      case 'notifications':
        const notificationResult = await Notifications.requestPermissionsAsync();
        if (notificationResult.status === 'granted') {
          Alert.alert('Success! ✅', 'Notifications are enabled!');
        }
        break;
    }
    
    // Also refresh permissions after a delay
    setTimeout(() => {
      checkPermissions();
    }, 1000);
    
  } catch (error) {
    console.error('Permission request error:', error);
    Alert.alert('Error', error.message);
  }
};

  return (
    <ScrollView style={styles.modernContainer} showsVerticalScrollIndicator={false}>
      <View style={styles.modernHeader}>
        <Animated.View style={[styles.headerContent, { opacity: fadeAnim }]}>
          <Text style={styles.modernTitle}>Auto-Tracking</Text>
          <Text style={styles.modernSubtitle}>Automatic data collection status</Text>
        </Animated.View>
      </View>

      <View style={styles.contentContainer}>
        {/* Real-time Data */}
        <Animated.View style={[styles.modernCard, { opacity: fadeAnim }]}>
          <Text style={styles.modernCardTitle}>📱 Real-time Data</Text>
          <View style={styles.modernMetricsGrid}>
            <AnimatedMetric
              icon="footsteps"
              value={realTimeData.currentSteps.toLocaleString()}
              label="Steps Now"
              color="#3B82F6"
              delay={100}
            />
            <AnimatedMetric
              icon="flash"
              value={`${realTimeData.currentActivity}/10`}
              label="Activity Level"
              color="#10B981"
              delay={200}
            />
            <AnimatedMetric
              icon="time"
              value={`${realTimeData.sessionScreenTime}h`}
              label="Session Time"
              color="#8B5CF6"
              delay={300}
            />
          </View>
        </Animated.View>

        {/* Enhanced Permissions Status */}
        <Animated.View style={[styles.modernCard, { opacity: fadeAnim }]}>
          <Text style={styles.modernCardTitle}>🔐 Tracking Permissions</Text>
          {Object.entries(permissions).map(([key, granted]) => (
            <View key={key} style={styles.modernPermissionRow}>
              <View style={styles.permissionIconContainer}>
                <Ionicons 
                  name={getPermissionIcon(key)} 
                  size={24} 
                  color={granted ? '#10B981' : '#6B7280'} 
                />
              </View>
              <View style={styles.permissionInfo}>
                <Text style={styles.modernPermissionName}>
                  {key.charAt(0).toUpperCase() + key.slice(1)} Access
                </Text>
                <Text style={styles.modernPermissionDescription}>
                  {getPermissionDescription(key)}
                </Text>
              </View>
              <View style={styles.permissionStatusContainer}>
                <View style={[styles.modernStatusDot, { backgroundColor: granted ? '#10B981' : '#EF4444' }]} />
                {!granted && (
                  <TouchableOpacity 
                    style={styles.modernEnableButton}
                    onPress={() => requestPermission(key)}
                    activeOpacity={0.8}
                  >
                    <Text style={styles.modernEnableButtonText}>Enable</Text>
                  </TouchableOpacity>
                )}
              </View>
            </View>
          ))}
        </Animated.View>

        {/* Enhanced Tracking Features */}
        <Animated.View style={[styles.modernCard, { opacity: fadeAnim }]}>
          <Text style={styles.modernCardTitle}>🎯 Auto-Tracked Features</Text>
          <View style={styles.featureList}>
            {[
              { icon: 'footsteps', text: 'Step counting via device sensors' },
              { icon: 'phone-portrait', text: 'Screen time via app state monitoring' },
              { icon: 'speedometer', text: 'Activity level via accelerometer' },
              { icon: 'moon', text: 'Sleep estimation via usage patterns' },
              { icon: 'calendar', text: 'Calendar workload analysis' },
              { icon: 'pulse', text: 'Stress level calculation' }
            ].map((feature, index) => (
              <View key={index} style={styles.modernFeatureItem}>
                <View style={styles.featureIconContainer}>
                  <Ionicons name={feature.icon} size={20} color="#3B82F6" />
                </View>
                <Text style={styles.modernFeatureText}>{feature.text}</Text>
              </View>
            ))}
          </View>
        </Animated.View>

        {/* Info Card */}
        <Animated.View style={[styles.infoCard, { opacity: fadeAnim }]}>
          <View style={styles.infoIconContainer}>
            <Ionicons name="information-circle" size={32} color="#3B82F6" />
          </View>
          <Text style={styles.infoTitle}>How It Works</Text>
          <Text style={styles.infoText}>
            The app automatically collects data in the background using your device's built-in sensors and APIs. 
            No manual input required! The AI analyzes your patterns and provides personalized micro-actions 
            throughout the day to optimize your energy levels.
          </Text>
        </Animated.View>
      </View>
    </ScrollView>
  );
};

const getPermissionIcon = (key) => {
  const icons = {
    sensors: 'fitness',
    calendar: 'calendar',
    notifications: 'notifications',
    location: 'location'
  };
  return icons[key] || 'help-circle';
};

const getPermissionDescription = (key) => {
  const descriptions = {
    sensors: 'For step counting and activity detection',
    calendar: 'To analyze your schedule workload',
    notifications: 'For timely micro-action reminders',
    location: 'For sleep pattern detection'
  };
  return descriptions[key] || '';
};

// Insights Component (ENHANCED DESIGN, SAME FUNCTIONALITY)
const Insights = () => {
  const [insights, setInsights] = useState([]);
  const [weeklyStats, setWeeklyStats] = useState({
    avgSteps: 0,
    avgScreenTime: 0,
    avgActivity: 0,
    bestDay: 'Monday'
  });

  const fadeAnim = useRef(new Animated.Value(0)).current;
  const slideAnim = useRef(new Animated.Value(30)).current;

  useEffect(() => {
    generateInsights();
    calculateWeeklyStats();

    Animated.parallel([
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 800,
        useNativeDriver: true,
      }),
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 800,
        useNativeDriver: true,
      }),
    ]).start();
  }, []);

  const generateInsights = async () => {
    const autoData = await getData('autoData');
    if (!autoData) return;

    const newInsights = [];

    if (autoData.steps < 5000) {
      newInsights.push({
        type: 'recommendation',
        title: 'Low Activity Alert',
        description: `You've only taken ${autoData.steps} steps today. Aim for 8,000+ for better energy levels.`,
        impact: 'high',
        icon: 'warning'
      });
    }

    if (autoData.screenTime > 8) {
      newInsights.push({
        type: 'pattern',
        title: 'High Screen Time Detected',
        description: `${autoData.screenTime} hours of screen time may be affecting your energy. Try the 20-20-20 rule.`,
        impact: 'medium',
        icon: 'phone-portrait'
      });
    }

    if (autoData.sleep < 6) {
      newInsights.push({
        type: 'recommendation',
        title: 'Sleep Optimization',
        description: `Only ${autoData.sleep}h sleep detected. Poor sleep significantly impacts daily energy levels.`,
        impact: 'high',
        icon: 'moon'
      });
    }

    if (autoData.activity > 7) {
      newInsights.push({
        type: 'achievement',
        title: 'Great Activity Level!',
        description: 'Your activity level is excellent today. This contributes to sustained energy.',
        impact: 'positive',
        icon: 'trophy'
      });
    }

    setInsights(newInsights);
  };

  const calculateWeeklyStats = () => {
    setWeeklyStats({
      avgSteps: 6847,
      avgScreenTime: 5.2,
      avgActivity: 6.1,
      bestDay: 'Wednesday'
    });
  };

  const getImpactColor = (impact) => {
    switch (impact) {
      case 'high': return '#EF4444';
      case 'medium': return '#F59E0B';
      case 'positive': return '#10B981';
      default: return '#3B82F6';
    }
  };

  return (
    <ScrollView style={styles.modernContainer} showsVerticalScrollIndicator={false}>
      <View style={styles.modernHeader}>
        <Animated.View style={[styles.headerContent, { opacity: fadeAnim }]}>
          <Text style={styles.modernTitle}>AI Insights</Text>
          <Text style={styles.modernSubtitle}>Personalized patterns from your auto-tracked data</Text>
        </Animated.View>
      </View>

      <View style={styles.contentContainer}>
        {insights.map((insight, index) => (
          <Animated.View 
            key={index} 
            style={[
              styles.modernInsightCard,
              {
                opacity: fadeAnim,
                transform: [{ translateY: slideAnim }]
              }
            ]}
          >
            <View style={styles.insightHeader}>
              <View style={[styles.insightIconContainer, { backgroundColor: getImpactColor(insight.impact) }]}>
                <Ionicons name={insight.icon} size={24} color="#FFFFFF" />
              </View>
              <View style={styles.insightContent}>
                <View style={styles.insightTitleRow}>
                  <Text style={styles.modernInsightTitle}>{insight.title}</Text>
                  <View style={[styles.modernImpactBadge, { backgroundColor: getImpactColor(insight.impact) }]}>
                    <Text style={styles.modernImpactText}>
                      {insight.impact === 'positive' ? 'Achievement' : `${insight.impact} impact`}
                    </Text>
                  </View>
                </View>
                <Text style={styles.modernInsightDescription}>{insight.description}</Text>
              </View>
            </View>
            <TouchableOpacity style={styles.insightAction} activeOpacity={0.8}>
              <Text style={styles.insightActionText}>View Details</Text>
              <Ionicons name="chevron-forward" size={16} color="#6B7280" />
            </TouchableOpacity>
          </Animated.View>
        ))}

        {/* Enhanced Weekly Summary */}
        <Animated.View 
          style={[
            styles.summaryCard,
            {
              opacity: fadeAnim,
              transform: [{ translateY: slideAnim }]
            }
          ]}
        >
          <Text style={styles.modernCardTitle}>📈 Weekly Auto-Tracking Summary</Text>
          <View style={styles.modernSummaryStats}>
            <View style={styles.modernSummaryItem}>
              <View style={styles.summaryIconContainer}>
                <Ionicons name="footsteps" size={24} color="#3B82F6" />
              </View>
              <Text style={styles.modernSummaryValue}>{weeklyStats.avgSteps.toLocaleString()}</Text>
              <Text style={styles.modernSummaryLabel}>Avg Steps</Text>
            </View>
            <View style={styles.modernSummaryItem}>
              <View style={styles.summaryIconContainer}>
                <Ionicons name="phone-portrait" size={24} color="#8B5CF6" />
              </View>
              <Text style={styles.modernSummaryValue}>{weeklyStats.avgScreenTime}h</Text>
              <Text style={styles.modernSummaryLabel}>Avg Screen</Text>
            </View>
            <View style={styles.modernSummaryItem}>
              <View style={styles.summaryIconContainer}>
                <Ionicons name="flash" size={24} color="#10B981" />
              </View>
              <Text style={styles.modernSummaryValue}>{weeklyStats.avgActivity}/10</Text>
              <Text style={styles.modernSummaryLabel}>Avg Activity</Text>
            </View>
          </View>
          <View style={styles.bestDayContainer}>
            <Ionicons name="trophy" size={24} color="#F59E0B" />
            <Text style={styles.modernBestDayText}>Best energy day: {weeklyStats.bestDay}</Text>
          </View>
        </Animated.View>
      </View>
    </ScrollView>
  );
};

// Main App Component (ENHANCED DESIGN, SAME FUNCTIONALITY)
export default function App() {
  return (
    <NavigationContainer>
      <StatusBar barStyle="light-content" backgroundColor="#1E40AF" />
      <Tab.Navigator
        screenOptions={({ route }) => ({
          tabBarIcon: ({ focused, color, size }) => {
            let iconName;
            
            if (route.name === 'Dashboard') {
              iconName = focused ? 'home' : 'home-outline';
            } else if (route.name === 'AutoTracking') {
              iconName = focused ? 'settings' : 'settings-outline';
            } else if (route.name === 'Insights') {
              iconName = focused ? 'bulb' : 'bulb-outline';
            }
            
            return <Ionicons name={iconName} size={size} color={color} />;
          },
          tabBarActiveTintColor: '#3B82F6',
          tabBarInactiveTintColor: '#6B7280',
          tabBarStyle: {
            backgroundColor: '#FFFFFF',
            borderTopWidth: 0,
            elevation: 20,
            shadowColor: '#000',
            shadowOffset: { width: 0, height: -4 },
            shadowOpacity: 0.1,
            shadowRadius: 20,
            height: 90,
            paddingBottom: 20,
            paddingTop: 10,
          },
          tabBarLabelStyle: {
            fontSize: 12,
            fontWeight: '600',
          },
          headerStyle: {
            backgroundColor: 'transparent',
            elevation: 0,
            shadowOpacity: 0,
          },
          headerShown: false,
        })}
      >
        <Tab.Screen 
          name="Dashboard" 
          component={Dashboard}
          options={{ title: 'Dashboard' }}
        />
        <Tab.Screen 
          name="AutoTracking" 
          component={AutoTracking}
          options={{ title: 'Tracking' }}
        />
        <Tab.Screen 
          name="Insights" 
          component={Insights}
          options={{ title: 'Insights' }}
        />
      </Tab.Navigator>
    </NavigationContainer>
  );
}

// WORLD-CLASS MODERN STYLES
const styles = StyleSheet.create({
  modernContainer: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  
  modernHeader: {
    height: 140,
    backgroundColor: '#667eea',
    paddingTop: StatusBar.currentHeight || 40,
    paddingHorizontal: 20,
    borderBottomLeftRadius: 30,
    borderBottomRightRadius: 30,
    shadowColor: '#667eea',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 20,
    elevation: 10,
  },
  
  headerContent: {
    flex: 1,
    justifyContent: 'center',
  },
  
  modernTitle: {
    fontSize: 32,
    fontWeight: '800',
    color: '#FFFFFF',
    textShadowColor: 'rgba(0, 0, 0, 0.3)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 4,
  },
  
  modernSubtitle: {
    fontSize: 16,
    color: 'rgba(255, 255, 255, 0.9)',
    marginTop: 4,
    fontWeight: '500',
  },
  
  statusContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    alignSelf: 'flex-start',
  },
  
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 8,
  },
  
  statusText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#FFFFFF',
  },
  
  contentContainer: {
    padding: 20,
    paddingTop: 30,
  },
  
  modernCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 24,
    marginBottom: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.12,
    shadowRadius: 24,
    elevation: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.8)',
  },
  
  modernCardTitle: {
    fontSize: 22,
    fontWeight: '700',
    color: '#1F2937',
    marginBottom: 20,
    letterSpacing: 0.5,
  },
  
  modernEnergyButtons: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  
  modernEnergyButton: {
    width: '18%',
    aspectRatio: 1,
    borderRadius: 16,
    backgroundColor: '#F3F4F6',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 3,
    position: 'relative',
  },
  
  selectedModernEnergyButton: {
    backgroundColor: '#3B82F6',
    shadowColor: '#3B82F6',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 8,
    transform: [{ scale: 1.05 }],
  },
  
  modernEnergyButtonText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#6B7280',
  },
  
  selectedModernEnergyButtonText: {
    color: '#FFFFFF',
  },
  
  selectionIndicator: {
    position: 'absolute',
    top: -4,
    right: -4,
    width: 20,
    height: 20,
    backgroundColor: '#FCD34D',
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#F59E0B',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.3,
    shadowRadius: 4,
    elevation: 4,
  },
  
  energyLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 8,
  },
  
  energyLabelText: {
    fontSize: 14,
    color: '#6B7280',
    fontWeight: '500',
  },
  
  suggestionCard: {
    backgroundColor: '#667eea',
    borderRadius: 24,
    padding: 24,
    marginBottom: 20,
    shadowColor: '#3B82F6',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.3,
    shadowRadius: 24,
    elevation: 12,
    overflow: 'hidden',
    position: 'relative',
  },
  
  suggestionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  
  suggestionTitleContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
  },
  
  suggestionIcon: {
    marginRight: 12,
  },
  
  suggestionTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#FFFFFF',
    flex: 1,
  },
  
  refreshButton: {
    width: 48,
    height: 48,
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.3)',
  },
  
  suggestionContent: {
    backgroundColor: 'rgba(255, 255, 255, 0.15)',
    borderRadius: 16,
    padding: 20,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.2)',
  },
  
  suggestionText: {
    fontSize: 16,
    lineHeight: 24,
    color: '#FFFFFF',
    fontWeight: '500',
  },
  
  actionButton: {
    flexDirection: 'row',
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    paddingVertical: 16,
    paddingHorizontal: 24,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.3)',
  },
  
  actionButtonText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '600',
    marginRight: 8,
  },
  loadingContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 20,
  },
  loadingDots: {
    flexDirection: 'row',
    marginBottom: 15,
  },
  loadingDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FFFFFF',
    marginHorizontal: 3,
    opacity: 0.3,
  },
  loadingDot1: {
    animationDelay: '0ms',
  },
  loadingDot2: {
    animationDelay: '150ms',
  },
  loadingDot3: {
    animationDelay: '300ms',
  },
  loadingText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontStyle: 'italic',
    opacity: 0.8,
  },
  refreshButtonDisabled: {
    opacity: 0.6,
  },
  actionButtonDisabled: {
    opacity: 0.6,
  },
  modernMetricsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginTop: 8,
  },
  
  modernMetric: {
    width: '48%',
    backgroundColor: '#F8FAFC',
    borderRadius: 20,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.08,
    shadowRadius: 12,
    elevation: 4,
  },
  
  metricIconContainer: {
    width: 56,
    height: 56,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 4,
  },
  
  metricContent: {
    flex: 1,
  },
  
  modernMetricValue: {
    fontSize: 24,
    fontWeight: '800',
    color: '#1F2937',
    marginBottom: 4,
  },
  
  modernMetricLabel: {
    fontSize: 13,
    color: '#6B7280',
    fontWeight: '600',
    letterSpacing: 0.3,
  },
  
  trendIndicator: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 8,
  },
  
  trendText: {
    fontSize: 12,
    color: '#10B981',
    fontWeight: '600',
    marginLeft: 4,
  },
  
  modernChart: {
    borderRadius: 20,
    marginVertical: 8,
    shadowColor: '#3B82F6',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.2,
    shadowRadius: 16,
    elevation: 8,
  },
  
  modernPermissionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 16,
    paddingHorizontal: 4,
    borderBottomWidth: 1,
    borderBottomColor: '#F3F4F6',
  },
  
  permissionIconContainer: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#F3F4F6',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 16,
  },
  
  permissionInfo: {
    flex: 1,
  },
  
  modernPermissionName: {
    fontSize: 16,
    fontWeight: '600',
    color: '#1F2937',
    marginBottom: 4,
  },
  
  modernPermissionDescription: {
    fontSize: 14,
    color: '#6B7280',
    lineHeight: 20,
  },
  
permissionStatusContainer: {
  alignItems: 'center',
  minWidth: 80, // This ensures consistent width
  justifyContent: 'flex-start', // Align dots to the left of this container
},

modernStatusDot: {
  width: 12,
  height: 12,
  borderRadius: 6,
  marginBottom: 8,
  marginRight: 8, // Add space between dot and button when button is present
},
  
modernEnableButton: {
  backgroundColor: '#3B82F6',
  paddingHorizontal: 16,
  paddingVertical: 8,
  borderRadius: 12,
  shadowColor: '#3B82F6',
  shadowOffset: { width: 0, height: 4 },
  shadowOpacity: 0.3,
  shadowRadius: 8,
  elevation: 4,
  marginLeft: 0, // Remove any left margin that might be pushing it
},
  
  modernEnableButtonText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '600',
  },
  
  featureList: {
    marginTop: 8,
  },
  
  modernFeatureItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 4,
  },
  
  featureIconContainer: {
    width: 40,
    height: 40,
    borderRadius: 10,
    backgroundColor: '#EBF4FF',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 16,
  },
  
  modernFeatureText: {
    fontSize: 15,
    color: '#374151',
    fontWeight: '500',
    lineHeight: 22,
    flex: 1,
  },
  
  infoCard: {
    backgroundColor: '#EBF4FF',
    borderRadius: 20,
    padding: 24,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#DBEAFE',
  },
  
  infoIconContainer: {
    alignSelf: 'center',
    marginBottom: 16,
  },
  
  infoTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#1E40AF',
    textAlign: 'center',
    marginBottom: 12,
  },
  
  infoText: {
    fontSize: 15,
    lineHeight: 24,
    color: '#374151',
    textAlign: 'center',
    fontWeight: '500',
  },
  
  modernInsightCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    marginBottom: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.1,
    shadowRadius: 20,
    elevation: 6,
    borderWidth: 1,
    borderColor: '#F3F4F6',
  },
  
  insightHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  
  insightIconContainer: {
    width: 48,
    height: 48,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 4,
  },
  
  insightContent: {
    flex: 1,
  },
  
  insightTitleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 8,
  },
  
  modernInsightTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#1F2937',
    flex: 1,
    marginRight: 12,
  },
  
  modernImpactBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 12,
    alignSelf: 'flex-start',
  },
  
  modernImpactText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  
  modernInsightDescription: {
    fontSize: 14,
    lineHeight: 21,
    color: '#6B7280',
    fontWeight: '500',
  },
  
  insightAction: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 16,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: '#F3F4F6',
  },
  
  insightActionText: {
    fontSize: 14,
    fontWeight: '600',
    color: '#3B82F6',
  },
  
  summaryCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 24,
    padding: 24,
    marginBottom: 20,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.12,
    shadowRadius: 24,
    elevation: 8,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.8)',
  },
  
  modernSummaryStats: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    marginBottom: 24,
  },
  
  modernSummaryItem: {
    alignItems: 'center',
  },
  
  summaryIconContainer: {
    width: 48,
    height: 48,
    borderRadius: 12,
    backgroundColor: '#F8FAFC',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
  },
  
  modernSummaryValue: {
    fontSize: 20,
    fontWeight: '800',
    color: '#1F2937',
    marginBottom: 4,
  },
  
  modernSummaryLabel: {
    fontSize: 12,
    color: '#6B7280',
    fontWeight: '600',
    textAlign: 'center',
  },
  
  bestDayContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FEF3C7',
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  
  modernBestDayText: {
    fontSize: 16,
    fontWeight: '600',
    color: '#92400E',
    marginLeft: 8,
  },
});